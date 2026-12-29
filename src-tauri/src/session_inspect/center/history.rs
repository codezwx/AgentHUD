//! Local day snapshot. No message text or paths are returned.
use super::super::{collect_at, SessionFeed};
use super::*;
use serde_json::Value;
use std::io::{Read, Seek, SeekFrom};

#[derive(serde::Serialize)]
pub(crate) struct Snapshot {
    feed: SessionFeed,
    matches: Vec<String>,
    partial: bool,
}

fn matches_message(line: &[u8], source: &str, term: &str, from: i64, to: i64) -> Option<bool> {
    let v: Value = serde_json::from_slice(line).ok()?;
    let time = chrono::DateTime::parse_from_rfc3339(v["timestamp"].as_str()?)
        .ok()?
        .timestamp_millis();
    if !(from..=to).contains(&time) {
        return Some(false);
    }
    let has = |s: &str| s.to_lowercase().contains(term);
    Some(match source {
        "codex" if v["type"] == "event_msg" && v["payload"]["type"] == "user_message" => {
            v["payload"]["message"].as_str().is_some_and(has)
        }
        "codex"
            if v["type"] == "response_item"
                && v["payload"]["type"] == "message"
                && v["payload"]["role"] == "user" =>
        {
            v["payload"]["content"].as_array().is_some_and(|parts| {
                parts.iter().any(|p| {
                    p["type"] == "input_text"
                        && p["text"].as_str().is_some_and(|s| {
                            !s.starts_with("<environment_context>")
                                && !s.starts_with("# AGENTS.md")
                                && has(s)
                        })
                })
            })
        }
        "claude" if v["type"] == "user" && v["isMeta"] != true => {
            let c = &v["message"]["content"];
            c.as_str().is_some_and(has)
                || c.as_array().is_some_and(|parts| {
                    parts
                        .iter()
                        .any(|p| p["type"] == "text" && p["text"].as_str().is_some_and(has))
                })
        }
        _ => false,
    })
}
fn snapshot(end: i64, term: String) -> Result<Snapshot, String> {
    let now = now_ms();
    if end < 0 || end > now + 26 * 3600_000 || term.len() > 512 {
        return Err("invalid day or keyword".into());
    }
    let to = end.min(now);
    let feed = collect_at(Some(24), true, true, true, Some(to))?;
    let from = feed.day_start.unwrap_or(to);
    let mut result = Snapshot {
        feed,
        matches: vec![],
        partial: false,
    };
    let term = term.trim().to_lowercase();
    if term.is_empty() {
        return Ok(result);
    }
    let mut remaining = 128 * 1024 * 1024u64;
    for source in ["codex", "claude"] {
        let candidates: Vec<_> = result
            .feed
            .sessions
            .iter()
            .filter(|s| s.source == source)
            .collect();
        if candidates.is_empty() {
            continue;
        }
        let dirs = if source == "codex" {
            crate::codex::session_roots()
        } else {
            crate::claude::project_roots()
        };
        let roots: Vec<_> = dirs
            .iter()
            .filter_map(|d| Some((d, d.canonicalize().ok()?)))
            .collect();
        let Some(conn) = open_source(source)? else {
            result.partial = true;
            continue;
        };
        let ids = candidates.iter().map(|s| s.session_id.as_str()).collect();
        let paths = lineage::indexed_paths(&conn, source, &ids).map_err(|_| "index")?;
        for s in candidates {
            let scan = || -> Option<(bool, bool, u64)> {
                let path = paths.get(&s.session_id)?.as_ref()?;
                if !approved(&roots, source, path) || remaining == 0 {
                    return None;
                }
                let key = task_key(source, path);
                if s.task_key.as_ref() != Some(&key) {
                    return None;
                }
                let mut file = std::fs::File::open(path).ok()?;
                let len = file.metadata().ok()?.len();
                let size = len.min(remaining).min(16 * 1024 * 1024);
                file.seek(SeekFrom::Start(len - size)).ok()?;
                let mut buf = Vec::new();
                file.take(size).read_to_end(&mut buf).ok()?;
                let found = buf
                    .split(|b| *b == b'\n')
                    .any(|line| matches_message(line, source, &term, from, to) == Some(true));
                Some((found, len > size, size))
            };
            if let Some((found, truncated, used)) = scan() {
                remaining -= used;
                result.partial |= truncated;
                if found {
                    result.matches.extend(s.task_key.clone())
                }
            } else {
                result.partial = true
            }
        }
    }
    Ok(result)
}
#[tauri::command]
pub(crate) async fn get_task_history(end: i64, term: String) -> Result<Snapshot, String> {
    tauri::async_runtime::spawn_blocking(move || snapshot(end, term))
        .await
        .map_err(|_| "history unavailable")?
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_user_messages_in_day() {
        let row=br#"{"timestamp":"1970-01-01T00:00:01Z","type":"event_msg","payload":{"type":"user_message","message":"Example"}}"#;
        assert_eq!(
            matches_message(row, "codex", "example", 0, 1000),
            Some(true)
        );
        assert_eq!(
            matches_message(row, "codex", "example", 1001, 3000),
            Some(false)
        );
        assert_eq!(
            matches_message(row, "claude", "example", 0, 1000),
            Some(false)
        );
        assert!(snapshot(-1, String::new()).is_err());
    }
    #[test]
    #[ignore = "local index only, counts only"]
    fn local_day_archive() {
        let s = snapshot(now_ms(), "的".into()).unwrap();
        assert!(!s.feed.sessions.is_empty());
        assert!(s
            .feed
            .sessions
            .iter()
            .all(|x| x.last_at <= s.feed.generated_at));
        println!(
            "HISTORY counts {} {} partial {}",
            s.feed.sessions.len(),
            s.matches.len(),
            s.partial
        );
    }
}
