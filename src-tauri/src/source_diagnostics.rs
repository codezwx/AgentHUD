//! On-demand local diagnostics. Only an explicit rescan may run an importer.
//! Never return SQLite errors, raw log lines, credentials or account metadata.
use rusqlite::{Connection, OpenFlags};
use serde::Serialize;
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    time::{Duration, UNIX_EPOCH},
};

#[derive(Serialize)]
pub(crate) struct Snapshot {
    source: String,
    roots: Vec<Root>,
    index: Option<Index>,
    index_error: bool,
    import_error: bool,
}

#[derive(Serialize)]
struct Root {
    path: String,
    present: bool,
    unreadable: bool,
    files: Option<usize>,
    skipped_copies: usize,
    latest_ms: Option<u64>,
}

#[derive(Serialize)]
struct Index {
    records: i64,
    sessions: i64,
    latest_ms: Option<i64>,
    duplicate_events: Option<i64>,
}

fn locations(source: &str) -> Result<Vec<PathBuf>, String> {
    use crate::*;
    let primary = |mut roots: Vec<PathBuf>, path: PathBuf| {
        if !path.is_dir() {
            roots.insert(0, path);
        }
        roots
    };
    Ok(match source {
        "codex" => primary(codex::session_roots(), codex::sessions_dir_path()),
        "claude" => primary(claude::project_roots(), claude::projects_dir_path()),
        "pi" => cindy::pi_roots(),
        "kimi" => vec![kimi::sessions_dir_path()],
        "dsh" => vec![dsh::sessions_root_path()],
        "opencode" => vec![opencodego::db_path()],
        "minimaxcode" => vec![minimaxcode::source_db_path()],
        "gemini" => vec![gemini::gemini_home().join("tmp")],
        "copilot" => copilot::session_root().into_iter().collect(),
        "zcode" => db::db_path().into_iter().collect(),
        _ => return Err("unsupported".into()),
    })
}

fn read_index(source: &str, path: &Path) -> Result<Option<Index>, ()> {
    if !path.try_exists().map_err(|_| ())? {
        return Ok(None);
    }
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(|_| ())?;
    db.busy_timeout(Duration::from_millis(600))
        .map_err(|_| ())?;
    // For sources with duplicate event copies, group by the indexed identity
    // once. Include legacy Copilot summaries as records, never as request counts.
    let sql = if matches!(source, "pi" | "gemini" | "copilot") {
        "SELECT COUNT(*),COUNT(DISTINCT session_id),MAX(started_at),
            (SELECT COUNT(*) FROM events)-COUNT(*) FROM usage_total"
    } else {
        "SELECT COUNT(*),COUNT(DISTINCT session_id),MAX(started_at),NULL FROM model_usage"
    };
    db.query_row(sql, [], |r| {
        Ok(Index {
            records: r.get(0)?,
            sessions: r.get(1)?,
            latest_ms: r.get(2)?,
            duplicate_events: r.get(3)?,
        })
    })
    .map(Some)
    .map_err(|_| ())
}

fn stamp(meta: &fs::Metadata) -> Option<u64> {
    Some(
        meta.modified()
            .ok()?
            .duration_since(UNIX_EPOCH)
            .ok()?
            .as_millis() as u64,
    )
}

fn inspect_roots(source: &str, paths: &[PathBuf]) -> Vec<Root> {
    let mut owners = HashMap::new();
    paths
        .iter()
        .enumerate()
        .map(|(i, path)| {
            let mut info = Root {
                path: path.to_string_lossy().into_owned(),
                present: false,
                unreadable: false,
                files: None,
                skipped_copies: 0,
                latest_ms: None,
            };
            let meta = match path.metadata() {
                Ok(meta) => meta,
                Err(e) => {
                    info.unreadable = e.kind() != std::io::ErrorKind::NotFound;
                    return info;
                }
            };
            info.present = true;
            if matches!(source, "zcode" | "opencode" | "minimaxcode") {
                info.unreadable = !meta.is_file() || fs::File::open(path).is_err();
                info.latest_ms = stamp(&meta);
                return info;
            }
            if fs::read_dir(path).is_err() {
                info.unreadable = true;
                return info;
            }
            let (depth, prefix) = match source {
                "codex" => (3, "rollout-"),
                "claude" => (5, ""),
                "pi" => (4, ""),
                _ => return info,
            };
            let mut files = vec![];
            crate::log_import::collect(path, depth, prefix, &mut files);
            info.files = Some(files.len());
            for file in files {
                let key = match source {
                    "codex" => Some(crate::codex::session_id_from_filename(&file)),
                    "claude" => Some(crate::claude::session_id_from_filename(&file)),
                    _ => None,
                };
                if key.is_some_and(|key| *owners.entry(key).or_insert(i) != i) {
                    info.skipped_copies += 1;
                    continue;
                }
                match file.metadata() {
                    Ok(meta) => info.latest_ms = info.latest_ms.max(stamp(&meta)),
                    Err(_) => info.unreadable = true,
                }
            }
            info
        })
        .collect()
}

fn refresh(source: &str) -> Result<(), String> {
    use crate::*;
    match source {
        "codex" => codex::import_incremental_force(),
        "claude" => claude::import_incremental_force(),
        "pi" => pi_usage::refresh(true),
        "dsh" => dsh::import_incremental_force(),
        "kimi" => kimi::import_incremental_force(),
        "opencode" => opencode::import_incremental_force(),
        "minimaxcode" => minimaxcode::import_incremental_force(),
        "gemini" => gemini_usage::refresh(true),
        "copilot" => copilot::refresh(true),
        "zcode" => Ok(()),
        _ => Err("unsupported".into()),
    }
}

#[tauri::command]
pub(crate) async fn inspect_usage_source(source: String, rescan: bool) -> Result<Snapshot, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let paths = locations(&source)?;
        let roots = inspect_roots(&source, &paths);
        let import_error = rescan && roots.iter().any(|r| r.present) && refresh(&source).is_err();
        let index = if source == "zcode" {
            paths
                .first()
                .map(|p| read_index(&source, p))
                .unwrap_or(Ok(None))
        } else {
            crate::request_logs::source_db_path(&source)
                .map_err(|_| ())
                .and_then(|p| read_index(&source, &p))
        };
        Ok(Snapshot {
            source,
            roots,
            index_error: index.is_err(),
            index: index.ok().flatten(),
            import_error,
        })
    })
    .await
    .map_err(|_| "diagnostic")?
}

#[tauri::command]
pub(crate) async fn open_usage_folder(source: String, path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let found = locations(&source)?
            .into_iter()
            .find(|p| p.to_str() == Some(&path))
            .ok_or("unknown")?;
        let folder = if found.is_file() {
            found.parent().ok_or("missing")?
        } else {
            found.as_path()
        };
        if !folder.is_dir() {
            return Err("missing".into());
        }
        open::that(folder).map_err(|_| "open".to_string())
    })
    .await
    .map_err(|_| "diagnostic")?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn missing_index_is_not_created_and_corruption_is_not_zero() {
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join("absent.sqlite");
        assert!(read_index("codex", &file).unwrap().is_none());
        assert!(!file.exists());
        fs::write(&file, "invalid sqlite file").unwrap();
        assert!(read_index("codex", &file).is_err());
        assert!(locations("../unexpected").is_err());
    }

    #[test]
    fn summary_counts_sessions_and_event_duplicates_without_returning_ids() {
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join("example.sqlite");
        let db = Connection::open(&file).unwrap();
        db.execute_batch(
            "CREATE TABLE events(session_id TEXT,started_at INTEGER);
            INSERT INTO events VALUES('secret',10),('secret',20),('secret',10),('other',40);
            CREATE VIEW usage_total AS SELECT DISTINCT * FROM events;
            CREATE VIEW model_usage AS SELECT * FROM usage_total;",
        )
        .unwrap();
        let stats = read_index("pi", &file).unwrap().unwrap();
        assert_eq!(
            (
                stats.records,
                stats.sessions,
                stats.latest_ms,
                stats.duplicate_events
            ),
            (3, 2, Some(40), Some(1))
        );
        assert!(!serde_json::to_string(&stats).unwrap().contains("secret"));
        assert_eq!(
            read_index("claude", &file)
                .unwrap()
                .unwrap()
                .duplicate_events,
            None
        );
    }

    #[test]
    fn root_details_distinguish_priority_and_pi_event_deduplication() {
        let tmp = tempfile::tempdir().unwrap();
        let roots = [
            tmp.path().join("missing"),
            tmp.path().join("official"),
            tmp.path().join("Cindy"),
        ];
        for dir in &roots[1..] {
            fs::create_dir(dir).unwrap();
            fs::write(dir.join("rollout-shared.jsonl"), "private").unwrap();
            fs::write(dir.join("ignored.txt"), "private").unwrap();
        }
        let rows = inspect_roots("codex", &roots);
        assert!(!rows[0].present && !rows[0].unreadable);
        assert_eq!(rows[1].files, Some(1));
        assert!(rows[1].latest_ms.is_some());
        assert_eq!(rows[2].skipped_copies, 1);
        assert_eq!(inspect_roots("pi", &roots)[2].skipped_copies, 0);
    }
}
