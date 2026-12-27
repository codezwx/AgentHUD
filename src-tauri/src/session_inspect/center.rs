//! Read only indexed, unambiguous local task roots. No client-supplied file
//! paths or log content cross the task-center IPC boundary.
use super::{lineage, now_ms, open_source, task_key};
use std::{
    collections::{HashMap, HashSet},
    path::PathBuf,
};

type Target = (String, String, String);
type Signals = HashMap<String, (&'static str, i64)>;

fn inspect(
    conn: &rusqlite::Connection,
    source: &str,
    roots: Vec<PathBuf>,
    targets: &[Target],
    now: i64,
    out: &mut Signals,
) {
    let wanted: HashSet<_> = targets
        .iter()
        .filter(|t| t.0 == source)
        .map(|t| t.1.as_str())
        .collect();
    if wanted.is_empty() {
        return;
    }
    let Ok(paths) = lineage::indexed_paths(conn, source, &wanted) else {
        return;
    };
    for (id, path) in paths {
        let Some(path) = path else { continue };
        let key = task_key(source, &path);
        if !targets
            .iter()
            .any(|t| t.0 == source && t.1 == id && t.2 == key)
        {
            continue;
        }
        let valid = roots.iter().any(|root| {
            let Some(relative) = lineage::checked_relative(root, &path) else {
                return false;
            };
            let valid_name = match source {
                "codex" => relative
                    .file_name()
                    .is_some_and(|n| n.to_string_lossy().starts_with("rollout-")),
                "claude" => relative.components().count() == 2,
                _ => false,
            };
            valid_name
                && root
                    .canonicalize()
                    .is_ok_and(|real| lineage::readable_log(&real, relative, &path))
        });
        if !valid {
            continue;
        }
        if let Some(signal) =
            crate::island::notify::latest_task_status(source, path, now - 72 * 3600_000, now)
        {
            out.insert(key, signal);
        }
    }
}

#[tauri::command]
pub(crate) async fn get_task_signals(targets: Vec<Target>) -> Result<Signals, String> {
    if targets.len() > 32 {
        return Err("too many tasks".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let now = now_ms();
        let mut out = Signals::new();
        for source in ["codex", "claude"] {
            if !targets.iter().any(|t| t.0 == source) {
                continue;
            }
            let Ok(Some(conn)) = open_source(source) else {
                continue;
            };
            let roots = if source == "codex" {
                crate::codex::session_roots()
            } else {
                crate::claude::project_roots()
            };
            inspect(&conn, source, roots, &targets, now, &mut out);
        }
        out
    })
    .await
    .map_err(|_| "task signals unavailable".to_owned())
}

#[cfg(test)]
mod tests {
    use super::super::fixture::Fixture;
    use super::*;
    use serde_json::json;

    #[test]
    fn explicit_questions_resolve_and_stale_keys_never_select_another_path() {
        let f = Fixture::new();
        let name = "project/main.jsonl";
        let key = task_key("claude", &f.dir.join(name));
        let get = |key: &str| {
            let mut out = Signals::new();
            inspect(
                &f.db,
                "claude",
                vec![f.dir.clone()],
                &[("claude".into(), "main".into(), key.into())],
                60000,
                &mut out,
            );
            out.get(key).copied()
        };
        let row = |kind: &str, msg: serde_json::Value| {
            format!(
                "{}\n",
                json!({
                    "timestamp":"1970-01-01T00:00:05Z","type":kind,"sessionId":"main","message":msg
                })
            )
        };
        let question = row(
            "assistant",
            json!({"content":[{"type":"tool_use","name":"AskUserQuestion","id":"q"}]}),
        );
        f.index(name, &question);
        assert_eq!(get(&key), Some(("waiting", 5000)));
        assert!(get("stale").is_none());
        let answered = question
            + &row(
                "user",
                json!({"content":[{"type":"tool_result","tool_use_id":"q"}]}),
            );
        f.index(name, &answered);
        assert_eq!(get(&key), None);
        let done = answered + &row("assistant", json!({"id":"a","stop_reason":"end_turn"}));
        f.index(name, &done);
        assert_eq!(get(&key), Some(("done", 5000)));
        f.index(
            name,
            &(done.clone() + &row("user", json!({"content":"next"}))),
        );
        assert_eq!(get(&key), None);
        f.index("other/main.jsonl", &done);
        assert_eq!(get(&key), None);
    }

    #[test]
    fn codex_aborted_and_terminal_errors_reset_on_later_turns() {
        let f = Fixture::new();
        let name = "rollout-example.jsonl";
        let header = "{\"type\":\"session_meta\",\"payload\":{\"id\":\"example\"}}\n";
        let event = |payload: serde_json::Value| {
            format!(
                "{}\n",
                json!({
                    "timestamp":"1970-01-01T00:00:05Z","type":"event_msg","payload":payload
                })
            )
        };
        let read = |data: &str| {
            f.index(name, &format!("{header}{data}"));
            crate::island::notify::latest_task_status("codex", f.dir.join(name), 0, 60000)
        };
        let failed =
            event(json!({"type":"turn_complete","turn_id":"a","error":{"message":"private"}}));
        assert_eq!(read(&failed), Some(("error", 5000)));
        let restart = failed + &event(json!({"type":"turn_started","turn_id":"b"}));
        assert_eq!(read(&restart), None);
        assert_eq!(
            read(&(restart + &event(json!({"type":"turn_aborted","turn_id":"b"})))),
            Some(("interrupted", 5000))
        );
    }
}
