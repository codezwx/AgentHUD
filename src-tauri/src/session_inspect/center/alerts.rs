//! Opt-in desktop alerts. Poll the same bounded, read-only feed as Task Center.
//! Never include labels, paths, prompt text or model output in notifications.
use super::{get_task_signals, now_ms, Signals, Target};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    sync::{Mutex, OnceLock},
};

#[derive(Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Preferences {
    enabled: bool,
    english: bool,
    codex: bool,
    claude: bool,
    muted: Vec<String>,
    events: Vec<String>,
    quiet: bool,
    minutes: i64,
}

fn path() -> Result<std::path::PathBuf, String> {
    Ok(crate::pricing::config_dir()?.join("task-alerts.json"))
}

fn settings() -> &'static Mutex<Option<Preferences>> {
    static PREFS: OnceLock<Mutex<Option<Preferences>>> = OnceLock::new();
    PREFS.get_or_init(|| {
        Mutex::new(
            path()
                .ok()
                .and_then(|p| std::fs::read(p).ok())
                .and_then(|b| serde_json::from_slice(&b).ok()),
        )
    })
}

#[tauri::command(async)]
pub fn task_alert_preferences(update: Option<Preferences>) -> Result<Option<Preferences>, String> {
    let mut config = settings().lock().map_err(|_| "busy")?;
    if let Some(next) = update {
        if !matches!(next.minutes, 5 | 15 | 30)
            || next.events.len() > 5
            || next.muted.len() > 256
            || next.muted.iter().any(|p| p.len() > 2048)
        {
            return Err("invalid alerts".into());
        }
        let file = path()?;
        std::fs::create_dir_all(file.parent().ok_or("missing parent")?)
            .map_err(|_| "config unavailable")?;
        crate::provider_credentials::atomic_write(
            &file,
            &serde_json::to_string(&next).map_err(|_| "invalid alerts")?,
        )?;
        *config = Some(next);
    }
    Ok(config.clone())
}

#[derive(Default)]
struct Watch {
    since: i64,
    seen: HashMap<String, i64>,
    running: HashMap<String, i64>,
}

struct Task {
    id: Target,
    last: i64,
    active: bool,
}

async fn read(p: &Preferences) -> Result<(Vec<Task>, Signals), String> {
    let feed = super::super::get_live_sessions(Some(1), Some(true), Some(false), Some(false), None)
        .await?;
    let visible = crate::agent_visibility::load();
    let mut items: Vec<_> = feed
        .sessions
        .into_iter()
        .filter(|s| {
            ((p.codex && s.source == "codex") || (p.claude && s.source == "claude"))
                && s.parent_session_id.is_none()
                && !s.parent_missing
                && crate::agent_visibility::is_visible_in(&visible, &s.source)
                && !s.project.as_ref().is_some_and(|v| p.muted.contains(v))
        })
        .filter_map(|s| {
            Some(Task {
                id: (s.source, s.session_id, s.task_key?),
                last: s.last_at,
                active: s.state == "running",
            })
        })
        .collect();
    items.sort_by_key(|t| std::cmp::Reverse(t.last));
    items.truncate(32);
    let signals = get_task_signals(items.iter().map(|t| t.id.clone()).collect(), None).await?;
    Ok((items, signals))
}

impl Watch {
    fn scan(&mut self, p: &Preferences, items: &[Task], signals: &Signals, now: i64) -> [usize; 5] {
        let mut counts = [0; 5];
        self.seen.retain(|_, at| *at > now - 3600000);
        self.running
            .retain(|k, t| *t > now - 3600000 && items.iter().any(|r| r.id.2 == *k));
        for task in items {
            let key = &task.id.2;
            let signal = signals
                .get(key)
                .copied()
                .filter(|(_, at)| *at >= task.last - 2000 && *at <= now);
            let (kind, at) = if let Some((state, at)) = signal {
                self.running.remove(key);
                if at <= self.since || at < now - 90000 {
                    continue;
                }
                (state, at)
            } else {
                if task.active {
                    self.running.insert(key.clone(), task.last);
                }
                if self.running.get(key) != Some(&task.last) || now - task.last < p.minutes * 60000
                {
                    continue;
                }
                ("quiet", task.last)
            };
            let Some(i) = ["waiting", "error", "interrupted", "done", "quiet"]
                .iter()
                .position(|v| *v == kind)
            else {
                continue;
            };
            let marker = format!("{key}-{kind}");
            if p.events.iter().any(|e| e == kind) && self.seen.get(&marker).is_none_or(|t| *t < at)
            {
                counts[i] += 1;
                self.seen.insert(marker, at);
            }
        }
        counts
    }
}

fn suppressed() -> bool {
    #[cfg(windows)]
    {
        use windows::Win32::UI::Shell::{SHQueryUserNotificationState, QUNS_ACCEPTS_NOTIFICATIONS};
        crate::island::foreground_fullscreen().is_some()
            || unsafe { SHQueryUserNotificationState() }
                .is_ok_and(|v| v != QUNS_ACCEPTS_NOTIFICATIONS)
    }
    #[cfg(not(windows))]
    {
        false
    }
}

pub(crate) fn spawn() {
    std::thread::spawn(|| {
        let mut previous = None;
        let mut watch = Watch::default();
        loop {
            let config = settings().lock().ok().and_then(|s| s.clone());
            if previous != config {
                previous = config.clone();
                watch = Watch {
                    since: now_ms(),
                    ..Default::default()
                };
            }
            if let Some(p) =
                config.filter(|v| v.enabled && (v.claude || v.codex) && !v.events.is_empty())
            {
                if let Ok((items, signals)) = tauri::async_runtime::block_on(read(&p)) {
                    let counts = watch.scan(&p, &items, &signals, now_ms());
                    if counts.iter().any(|n| *n > 0)
                        && !(p.quiet && suppressed())
                        && settings().lock().is_ok_and(|v| *v == previous)
                    {
                        let names = if p.english {
                            [
                                "Waiting",
                                "Errors",
                                "Interrupted",
                                "Ended",
                                "Check progress",
                            ]
                        } else {
                            [
                                "等待回答",
                                "请求出错",
                                "已中断",
                                "本轮结束",
                                "暂无新请求，请检查进度",
                            ]
                        };
                        let summary = names
                            .iter()
                            .zip(counts)
                            .filter(|(_, n)| *n > 0)
                            .map(|(s, n)| format!("{s} {n}"))
                            .collect::<Vec<_>>()
                            .join(" · ");
                        crate::notify("AgentHUD".into(), summary);
                    }
                }
            }
            std::thread::sleep(std::time::Duration::from_secs(30));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn alert_merge_once_and_no_stale_replay() {
        let p = Preferences {
            minutes: 5,
            events: vec!["done".into(), "quiet".into()],
            ..Default::default()
        };
        let mut w = Watch {
            since: 10000,
            ..Default::default()
        };
        let tasks = ["a", "b", "c", "d"].map(|key| Task {
            id: ("codex".into(), "".into(), key.into()),
            last: 10000,
            active: true,
        });
        let signals = HashMap::from([
            ("a".into(), ("done", 10100)),
            ("b".into(), ("done", 10100)),
            ("c".into(), ("done", 9900)),
        ]);
        assert_eq!(w.scan(&p, &tasks, &signals, 11000), [0, 0, 0, 2, 0]);
        assert_eq!(w.scan(&p, &tasks, &signals, 12000), [0; 5]);
        assert_eq!(w.scan(&p, &tasks, &signals, 311000), [0, 0, 0, 0, 1]);
        assert_eq!(w.scan(&p, &tasks, &signals, 312000), [0; 5]);
    }

    #[test]
    #[ignore = "read-only local task summary, no desktop notification"]
    fn local_task_alert_summary() {
        let p = Preferences {
            codex: true,
            claude: true,
            ..Default::default()
        };
        let (items, signals) = tauri::async_runtime::block_on(read(&p)).ok().unwrap();
        assert!(items.len() <= 32 && signals.len() <= items.len());
        println!("TASK_TOTALS {} {}", items.len(), signals.len());
    }
}
