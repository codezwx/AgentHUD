//! Read only indexed, unambiguous local task roots. No client-supplied file
//! paths or log content cross the task-center IPC boundary.
pub(crate) mod alerts;
pub(crate) mod history;
use super::{lineage, now_ms, open_source, task_key};
use std::{
    collections::{HashMap, HashSet},
    path::PathBuf,
    sync::{Mutex, OnceLock},
    time::SystemTime,
};

type Target = (String, String, String);
type Signals = HashMap<String, (&'static str, i64)>;
type Signal = Option<(&'static str, i64)>;
type Signature = (u64, SystemTime, Option<SystemTime>);
const HISTORY: i64 = 72 * 3600_000;

fn signature(path: &std::path::Path) -> Option<Signature> {
    let info = path.metadata().ok()?;
    Some((info.len(), info.modified().ok()?, info.created().ok()))
}

// Cache only the opaque task key, file signature and derived state. All path
// checks run first. Never hold a shared lock over filesystem work.
fn cached_signal(
    key: &str,
    path: &std::path::Path,
    now: i64,
    read: impl FnOnce() -> Signal,
) -> Signal {
    type Cache = HashMap<String, (Signature, i64, Signal)>;
    static CACHE: OnceLock<Mutex<Cache>> = OnceLock::new();
    let cache = CACHE.get_or_init(Default::default);
    let Some(before) = signature(path) else {
        return read();
    };
    if let Some((stamp, at, value)) = cache.lock().ok().and_then(|map| map.get(key).copied()) {
        let ttl = if value.is_some() { 75_000 } else { 30_000 };
        if before == stamp && (0..ttl).contains(&now.saturating_sub(at)) {
            return value.filter(|(_, time)| *time > now - HISTORY && *time <= now);
        }
    }
    let result = read();
    if signature(path) == Some(before) {
        if let Ok(mut map) = cache.lock() {
            if map.len() >= 64 && !map.contains_key(key) {
                map.retain(|_, (_, at, _)| (0..75_000).contains(&now.saturating_sub(*at)));
                if map.len() >= 64 {
                    if let Some(oldest) = map
                        .iter()
                        .min_by_key(|(_, entry)| entry.1)
                        .map(|(k, _)| k.clone())
                    {
                        map.remove(&oldest);
                    }
                }
            }
            map.insert(key.to_owned(), (before, now, result));
        }
    }
    result
}

fn task_status(
    roots: &[(&PathBuf, PathBuf)],
    source: &str,
    path: &PathBuf,
    key: &str,
    now: i64,
) -> Signal {
    if !approved(roots, source, path) { return None; }
    cached_signal(key, path, now, || {
        crate::island::notify::latest_task_status(source, path.clone(), now - HISTORY, now)
    })
}

fn approved(roots: &[(&PathBuf, PathBuf)], source: &str, path: &PathBuf) -> bool {
    roots.iter().any(|(root, real)| {
        let Some(relative) = lineage::checked_relative(root, path) else {
            return false;
        };
        let valid_name = match source {
            "codex" => relative
                .file_name()
                .is_some_and(|n| n.to_string_lossy().starts_with("rollout-")),
            "claude" => {
                relative.components().count() == 2
                    && !relative
                        .file_name()
                        .is_some_and(|n| n.to_string_lossy().starts_with("agent-"))
            }
            _ => false,
        };
        valid_name && lineage::readable_log(real, relative, path)
    })
}

pub(crate) fn recent_states(paths: &[(&str, PathBuf)], now: i64) -> Vec<&'static str> {
    let mut states = Vec::new();
    for source in ["codex", "claude"] {
        if !paths.iter().any(|(s, _)| *s == source) {
            continue;
        }
        let dirs = if source == "codex" {
            crate::codex::session_roots()
        } else {
            crate::claude::project_roots()
        };
        let roots: Vec<_> = dirs
            .iter()
            .filter_map(|r| Some((r, r.canonicalize().ok()?)))
            .collect();
        for (_, path) in paths.iter().take(32).filter(|(s, _)| *s == source) {
            if let Some((state, at)) =
                task_status(&roots, source, path, &task_key(source, path), now)
            {
                if (0..300_000).contains(&(now - at)) {
                    states.push(state);
                }
            }
        }
    }
    states
}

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
    let roots: Vec<_> = roots
        .iter()
        .filter_map(|root| Some((root, root.canonicalize().ok()?)))
        .collect();
    for (id, path) in paths {
        let Some(path) = path else { continue };
        let key = task_key(source, &path);
        if !targets
            .iter()
            .any(|t| t.0 == source && t.1 == id && t.2 == key)
        {
            continue;
        }
        let result = if now < now_ms() - 60_000 {
            approved(&roots, source, &path).then(|| crate::island::notify::latest_task_status(source, path, now - HISTORY, now)).flatten()
        } else { task_status(&roots, source, &path, &key, now) };
        if let Some(signal) = result {
            out.insert(key, signal);
        }
    }
}

#[tauri::command]
pub(crate) async fn get_task_signals(targets: Vec<Target>, as_of: Option<i64>) -> Result<Signals, String> {
    if targets.len() > 32 {
        return Err("too many tasks".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let now = as_of.unwrap_or_else(now_ms).clamp(0, now_ms());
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
    fn unchanged_tail_costs_no_second_scan_but_changes_and_time_invalidate() {
        let f = Fixture::new();
        let path = f.dir.join("cache.jsonl");
        let key = task_key("claude", &path);
        std::fs::write(&path, "first").unwrap();
        let calls = std::cell::Cell::new(0);
        let check = |now| {
            cached_signal(&key, &path, now, || {
                calls.set(calls.get() + 1);
                Some(("done", 10_000))
            })
        };
        check(20_000);
        for t in [35_000, 50_000, 65_000, 80_000] {
            assert_eq!(check(t), Some(("done", 10_000)));
        }
        assert_eq!(calls.get(), 1);
        check(95_000);
        std::fs::write(&path, "changed length").unwrap();
        check(96_000);
        std::fs::write(&path, "x").unwrap();
        check(97_000);
        check(94_000);
        assert_eq!(calls.get(), 5);
        check(HISTORY);
        assert_eq!(check(HISTORY + 10_000), None);
    }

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
