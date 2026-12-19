//! Run with scripts/asset-migration-test.py and the compiled Rust lib test binary.
use super::*;
use std::{env, fs, path::Path};

const NAME: &str = "migration-demo";
const FIRST: &str = "---\nname: migration-demo\ndescription: 迁移验收\n---\nfirst\n";
const SECOND: &str = "---\nname: migration-demo\ndescription: 迁移验收\n---\nsecond\n";

#[test]
#[ignore = "requires the disposable Flask server and device provided by the migration runner"]
fn loopback_migration() {
    let port = env::var("ASSET_TEST_PORT").unwrap().parse().unwrap();
    let token = env::var("ASSET_TEST_TOKEN").unwrap();
    assert!(transport::MIGRATION_DEVICE.set((port, token)).is_ok());
    let root = tests_support::temp_root("migration");
    tauri::async_runtime::block_on(async {
        assert!(agent_assets_server_status().await.unwrap().supported);
        match env::var("ASSET_TEST_ROLE").unwrap().as_str() {
            "source" => upload(&root).await,
            "destination" => restore(&root).await,
            _ => panic!("unexpected migration role"),
        }
    });
    fs::remove_dir_all(root).unwrap();
}

async fn upload(root: &Path) {
    let dir = root.join(".claude/skills").join(NAME);
    fs::create_dir_all(dir.join("assets")).unwrap();
    let entry = dir.join("SKILL.md");
    fs::write(&entry, FIRST).unwrap();
    fs::write(dir.join("assets/data.bin"), [0, 255, 7]).unwrap();
    let project = || Some(root.to_string_lossy().into_owned());
    let source = || LocalSource {
        tool: "claude".into(),
        scope: Scope::Project,
        kind: AssetKind::Skill,
        native_id: NAME.into(),
        project_root: project(),
        source_override: None,
    };
    let items = agent_assets_discover("claude".into(), AssetKind::Skill, Scope::Project, project())
        .await
        .unwrap();
    assert_eq!(items[0].native_id, NAME);
    let report = agent_assets_inspect(
        "claude".into(),
        AssetKind::Skill,
        Scope::Project,
        NAME.into(),
        project(),
    )
    .await
    .unwrap();
    assert_eq!(report.files.len(), 2);
    let mut previews = agent_assets_preview_batch(
        "test".into(),
        "claude".into(),
        AssetKind::Skill,
        Scope::Project,
        vec![NAME.into(), "missing".into()],
        project(),
    )
    .await
    .unwrap();
    assert!(previews.pop().unwrap().is_err());
    let baseline = previews.pop().unwrap().unwrap().baseline;
    let create = || UploadTarget::Create {
        request_id: "migration-create".into(),
    };
    fs::write(&entry, SECOND).unwrap();
    let changed = agent_assets_upload_local(source(), baseline, create())
        .await
        .unwrap_err();
    assert_eq!(changed.code(), "CONTENT_CHANGED");
    fs::write(&entry, FIRST).unwrap();
    let send = |target| async move {
        let preview = agent_assets_preview_upload(source()).await.unwrap();
        agent_assets_upload_local(source(), preview.baseline, target).await
    };
    let first = send(create()).await.unwrap();
    assert_eq!(first.asset.latest_version, 1);
    assert!(send(create()).await.unwrap().replayed);
    fs::write(&entry, SECOND).unwrap();
    let update = || UploadTarget::Update {
        asset_id: first.asset.asset_id.clone(),
        expected_version: 1,
    };
    assert_eq!(send(update()).await.unwrap().revision.version, 2);
    assert_eq!(send(update()).await.unwrap_err().code(), "VERSION_CONFLICT");
}

async fn restore(root: &Path) {
    let page = agent_assets_list_remote(ListQuery {
        native_ids: Some(vec![NAME.into()]),
        ..Default::default()
    })
    .await
    .unwrap();
    assert_eq!(page.total, 1);
    let asset = &page.items[0];
    let id = || asset.asset_id.clone();
    let revisions = agent_assets_list_revisions(id()).await.unwrap();
    assert_eq!(
        revisions.iter().map(|r| r.version).collect::<Vec<_>>(),
        [2, 1]
    );
    let preview = agent_assets_preview_remote(id(), 2).await.unwrap();
    let wire = serde_json::to_value(preview).unwrap();
    assert!(wire.get("contents").is_none());
    let baseline = || serde_json::from_value::<bundle::Fingerprint>(wire.clone()).unwrap();
    assert_eq!(wire["manifest_sha256"], asset.latest_manifest_sha256);
    let manifest: bundle::AssetManifest = serde_json::from_value(wire["manifest"].clone()).unwrap();
    let project = root.join("target");
    let probe = || {
        install::agent_assets_preview_install(
            manifest.clone(),
            Scope::Project,
            Some(project.clone()),
        )
    };
    let install = |version, overwrite, expected, fingerprint| {
        agent_assets_install_remote(
            id(),
            version,
            Scope::Project,
            Some(project.to_string_lossy().into_owned()),
            overwrite,
            fingerprint,
            Some(expected),
        )
    };
    let initial = probe().await.unwrap();
    assert!(!project.exists());
    assert_eq!(
        install(1, false, initial, Some(baseline()))
            .await
            .unwrap_err()
            .code(),
        "CONTENT_CHANGED"
    );
    let first = install(1, false, probe().await.unwrap(), None)
        .await
        .unwrap();
    assert_eq!(first.installed_paths.len(), 2);
    let dir = project.join(".claude/skills").join(NAME);
    assert_eq!(fs::read_to_string(dir.join("SKILL.md")).unwrap(), FIRST);
    let skip = install(2, false, probe().await.unwrap(), Some(baseline()))
        .await
        .unwrap();
    assert_eq!(skip.skipped.len(), 1);
    let updated = install(2, true, probe().await.unwrap(), Some(baseline()))
        .await
        .unwrap();
    let backup = Path::new(updated.backup_dir.as_ref().unwrap()).join(NAME);
    assert_eq!(fs::read_to_string(backup.join("SKILL.md")).unwrap(), FIRST);
    assert_eq!(fs::read_to_string(dir.join("SKILL.md")).unwrap(), SECOND);
    assert_eq!(fs::read(dir.join("assets/data.bin")).unwrap(), [0, 255, 7]);
    let dest = root.join("export");
    let exported = agent_assets_export_source(
        ExportSource::Remote {
            asset_id: id(),
            version: 2,
            baseline: Some(baseline()),
        },
        dest.to_string_lossy().into_owned(),
        false,
        None,
    )
    .await
    .unwrap();
    assert_eq!(exported.written.len(), 2);
    let imported = agent_assets_import_files(
        "claude".into(),
        "skill".into(),
        vec![dest
            .join("claude-skill-migration-demo")
            .to_string_lossy()
            .into_owned()],
    )
    .await;
    assert!(imported[0].importable);
    assert_eq!(
        agent_assets_delete_remote(id(), 1)
            .await
            .unwrap_err()
            .code(),
        "VERSION_CONFLICT"
    );
    agent_assets_delete_remote(id(), 2).await.unwrap();
    assert!(agent_assets_fetch_bundle(id(), 2).await.is_err());
    assert_eq!(
        agent_assets_list_remote(ListQuery::default())
            .await
            .unwrap()
            .total,
        0
    );
    assert!(dir.join("SKILL.md").exists());
}
