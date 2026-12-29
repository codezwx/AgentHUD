//! Explicit opt-in, in-memory only. Do not pass titles, paths, IDs, or messages.
use serde::{Deserialize, Serialize};
use std::sync::mpsc::{self, Receiver};
use std::time::{Duration, Instant};

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub(crate) struct Row {
    source: String,
    project: String,
    status: String,
    seconds: u32,
}

fn valid_project(name: &str) -> bool {
    name.chars().count() <= 48
        && name != "."
        && name != ".."
        && !name
            .chars()
            .any(|c| c.is_control() || matches!(c, '/' | '\\' | ':' | '@'))
}

pub(super) fn receive(rows: &Option<Vec<Row>>, enabled: bool) -> Option<Vec<Row>> {
    if !enabled {
        return None;
    }
    rows.as_ref()
        .filter(|rows| {
            rows.len() <= 12
                && rows.iter().all(|r| {
                    matches!(
                        r.source.as_str(),
                        "codex" | "claude" | "opencode" | "cursor" | "kimi" | "gemini" | "pi"
                    ) && matches!(
                        r.status.as_str(),
                        "waiting" | "error" | "done" | "interrupted" | "active" | "idle"
                    ) && valid_project(&r.project)
                        && r.seconds <= 3600
                })
        })
        .cloned()
}

#[tauri::command]
pub(crate) async fn get_office_tasks() -> Result<Vec<Row>, String> {
    use crate::session_inspect::{center::get_task_signals, collect_at};
    let now = chrono::Utc::now().timestamp_millis();
    let feed = tauri::async_runtime::spawn_blocking(move || {
        collect_at(Some(1), true, false, false, Some(now))
    })
    .await
    .map_err(|_| "office unavailable")??;
    let visible = crate::agent_visibility::load();
    let sessions: Vec<_> = feed
        .sessions
        .into_iter()
        .filter(|s| {
            matches!(
                s.source.as_str(),
                "codex" | "claude" | "opencode" | "cursor" | "kimi" | "gemini" | "pi"
            ) && crate::agent_visibility::is_visible_in(&visible, &s.source)
                && s.parent_session_id.is_none()
                && !s.parent_missing
                && now - s.last_at < 300000
        })
        .take(12)
        .collect();
    let targets = sessions
        .iter()
        .filter_map(|s| Some((s.source.clone(), s.session_id.clone(), s.task_key.clone()?)))
        .collect();
    let events = get_task_signals(targets, None).await.unwrap_or_default();
    Ok(sessions
        .into_iter()
        .map(|s| {
            let project = s
                .project
                .as_deref()
                .unwrap_or("")
                .trim_end_matches(['/', '\\'])
                .rsplit(['/', '\\'])
                .next()
                .filter(|p| valid_project(p))
                .unwrap_or("")
                .to_owned();
            let (status, end) = s
                .task_key
                .as_ref()
                .and_then(|k| events.get(k))
                .copied()
                .filter(|(_, at)| *at >= s.last_at - 2000)
                .unwrap_or(if now - s.last_at < 180000 {
                    ("active", now)
                } else {
                    ("idle", s.last_at)
                });
            Row {
                source: s.source,
                project,
                status: status.into(),
                seconds: ((end - s.started_at) / 1000).clamp(0, 3600) as u32,
            }
        })
        .collect())
}

#[derive(Default)]
pub(super) struct Probe {
    pending: Option<Receiver<Vec<Row>>>,
    started: Option<Instant>,
    ready: Option<Vec<Row>>,
}
impl Probe {
    pub(super) fn read(&mut self, enabled: bool, now: Instant) -> Option<Vec<Row>> {
        if !enabled {
            *self = Self::default();
            return None;
        }
        let age = self
            .started
            .map(|t| now.saturating_duration_since(t))
            .unwrap_or(Duration::MAX);
        if let Some(rx) = &self.pending {
            match rx.try_recv() {
                Ok(v) => {
                    self.pending = None;
                    self.ready = Some(v);
                }
                Err(mpsc::TryRecvError::Disconnected) => {
                    self.pending = None;
                    self.ready = None;
                }
                _ => {}
            }
        }
        if age >= Duration::from_secs(15) {
            self.ready = None;
        }
        if self.pending.is_none() && age >= Duration::from_secs(10) {
            self.started = Some(now);
            let (tx, rx) = mpsc::channel();
            self.pending = Some(rx);
            tauri::async_runtime::spawn(async move {
                if let Ok(v) = get_office_tasks().await {
                    let _ = tx.send(v);
                }
            });
        }
        self.ready.clone()
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn office_rows_are_opt_in() {
        assert!(receive(&Some(vec![]), false).is_none());
        assert!(!valid_project("C:/work"));
        assert!(!valid_project("a\\b"));
        assert!(!valid_project("a@b"));
        assert!(valid_project("项目 A"));
    }
    #[test]
    #[ignore = "only totals, no publishing"]
    fn local_office_rows() {
        let v = tauri::async_runtime::block_on(get_office_tasks()).unwrap();
        assert!(receive(&Some(v.clone()), true).is_some());
        println!(
            "OFFICE_ROWS {} {}",
            v.len(),
            v.iter().filter(|r| !r.project.is_empty()).count()
        );
    }
}
