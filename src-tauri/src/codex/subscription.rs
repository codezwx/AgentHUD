//! Explicit, local Codex app-server refresh. Never used by background polling.
//! https://developers.openai.com/codex/app-server/#authentication
use serde_json::{json, Value};
use std::{
    path::PathBuf,
    process::Stdio,
    sync::Mutex,
    time::{Duration, Instant},
};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    process::Command,
};

fn executable() -> Option<PathBuf> {
    // No shell, project-local wrappers, user-provided executable or working-directory lookup.
    #[cfg(windows)]
    {
        let root = PathBuf::from(std::env::var_os("ProgramFiles")?).join("WindowsApps");
        let valid = |p: &std::path::Path| {
            p.starts_with(&root)
                && p.ends_with(r"app\resources\codex.exe")
                && p.ancestors().nth(3).is_some_and(|dir| {
                    dir.parent() == Some(root.as_path())
                        && dir.file_name().and_then(|s| s.to_str()).is_some_and(|s| {
                            s.starts_with("OpenAI.Codex_") && s.ends_with("__2p2nqsd0c76g0")
                        })
                })
                && p.is_file()
        };
        if let Some(cli) = std::env::var_os("PATH").and_then(|paths| {
            std::env::split_paths(&paths)
                .map(|dir| dir.join("codex.exe"))
                .find(|p| valid(p))
        }) {
            return Some(cli);
        }
        std::fs::read_dir(&root)
            .ok()?
            .flatten()
            .map(|e| e.path().join(r"app\resources\codex.exe"))
            .filter(|p| valid(p))
            .max_by_key(|p| p.metadata().ok().and_then(|m| m.modified().ok()))
    }
    #[cfg(not(windows))]
    {
        [
            "/Applications/Codex.app/Contents/Resources/codex",
            "/usr/local/bin/codex",
            "/usr/bin/codex",
            "/opt/homebrew/bin/codex",
        ]
        .into_iter()
        .map(PathBuf::from)
        .find(|p| p.is_file())
    }
}

async fn reply(
    reader: &mut (impl tokio::io::AsyncBufRead + Unpin),
    id: u32,
) -> Result<Value, &'static str> {
    for _ in 0..64 {
        let mut buf = Vec::new();
        (&mut *reader)
            .take(128 * 1024)
            .read_until(b'\n', &mut buf)
            .await
            .map_err(|_| "client")?;
        if buf.last() != Some(&b'\n') {
            return Err("client");
        }
        let msg: Value = serde_json::from_slice(&buf).map_err(|_| "client")?;
        if msg["id"].as_u64() == Some(id.into()) {
            if msg.get("error").is_some() {
                return Err("rejected");
            }
            return msg.get("result").cloned().ok_or("client");
        }
    }
    Err("client")
}

async fn query(refresh: bool, marker: &str) -> Result<i64, &'static str> {
    let current = || {
        super::local_subscription_hint(chrono::Utc::now().timestamp_millis())
            .filter(|h| h.marker.as_deref() == Some(marker))
            .ok_or("changed")
    };
    current()?;
    let mut cmd = Command::new(executable().ok_or("not_installed")?);
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    let home = super::codex_home().canonicalize().map_err(|_| "client")?;
    let mut child = cmd
        .args(["app-server", "--listen", "stdio://"])
        .current_dir(&home)
        .env("CODEX_HOME", &home)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .map_err(|_| "client")?;
    let mut input = child.stdin.take().ok_or("client")?;
    let mut reader = BufReader::new(child.stdout.take().ok_or("client")?);
    let init = json!({"id":0,"method":"initialize","params":{"clientInfo":{"name":"agenthud","title":"AgentHUD","version":env!("CARGO_PKG_VERSION")}}});
    input
        .write_all(format!("{init}\n").as_bytes())
        .await
        .map_err(|_| "client")?;
    reply(&mut reader, 0).await?;
    input
        .write_all(b"{\"method\":\"initialized\",\"params\":{}}\n")
        .await
        .map_err(|_| "client")?;
    for id in 1..=if refresh { 2 } else { 1 } {
        current()?;
        let request = json!({"id":id,"method":"account/read","params":{"refreshToken":id==2}});
        input
            .write_all(format!("{request}\n").as_bytes())
            .await
            .map_err(|_| "client")?;
        let data = reply(&mut reader, id).await?;
        if data["account"]["type"] != "chatgpt" {
            return Err("unsupported");
        }
    }
    drop(input);
    let _ = tokio::time::timeout(Duration::from_secs(2), child.wait()).await;
    current()?.until.ok_or("missing")
}

#[tauri::command]
pub(crate) async fn refresh_codex_subscription(
    window: tauri::WebviewWindow,
    marker: String,
) -> Result<i64, &'static str> {
    if window.label() != "main-window"
        || !crate::agent_visibility::is_visible_in(&crate::agent_visibility::load(), "codex")
    {
        return Err("unsupported");
    }
    static LAST: Mutex<Option<Instant>> = Mutex::new(None);
    {
        let mut last = LAST.lock().map_err(|_| "busy")?;
        if last.is_some_and(|t| t.elapsed() < Duration::from_secs(90)) {
            return Err("busy");
        }
        *last = Some(Instant::now());
    }
    tokio::time::timeout(Duration::from_secs(45), query(true, &marker))
        .await
        .map_err(|_| "timeout")?
}

#[test]
#[ignore = "read-only integration with the installed official client; never forces a refresh"]
fn installed_subscription_date() {
    let h = super::local_subscription_hint(chrono::Utc::now().timestamp_millis()).unwrap();
    let ms = tauri::async_runtime::block_on(query(false, h.marker.as_ref().unwrap())).unwrap();
    let date = chrono::DateTime::from_timestamp_millis(ms)
        .unwrap()
        .with_timezone(&chrono::Local);
    println!(
        "AUDIT valid subscription date {}",
        date.format("%Y-%m-%d %H:%M:%S %:z")
    );
    assert_eq!(h.until, Some(ms));
}
