//! Counts have no cross-device task identity. Notify on observed increases only.
use super::{board, Identity, SpeedHudConfig, TaskBoard, CACHE};
use std::collections::HashMap;
use std::time::{Duration, Instant};

#[derive(Default)]
pub(super) struct Alerts {
    baseline: HashMap<String, (u8, u8)>,
    sent: Option<Instant>,
    checked: Option<Instant>,
}

impl Alerts {
    fn change(&mut self, snapshot: TaskBoard, now: Instant) -> Option<(u32, u32)> {
        if self
            .checked
            .is_some_and(|at| now.saturating_duration_since(at) > Duration::from_secs(5))
        {
            self.baseline.clear();
        }
        self.checked = Some(now);
        let allow = self
            .sent
            .is_none_or(|at| now.saturating_duration_since(at) >= Duration::from_secs(60));
        let (mut questions, mut errors) = (0, 0);
        let mut next = HashMap::new();
        for row in snapshot.devices {
            let current = (row.task_counts.waiting, row.task_counts.errors);
            let old = self.baseline.get(&row.id).copied().unwrap_or(current);
            // During cooldown keep outstanding increases only while still present.
            let value = if allow {
                questions += u32::from(current.0.saturating_sub(old.0));
                errors += u32::from(current.1.saturating_sub(old.1));
                current
            } else {
                (old.0.min(current.0), old.1.min(current.1))
            };
            next.insert(row.id, value);
        }
        self.baseline = next;
        if questions + errors == 0 {
            return None;
        }
        self.sent = Some(now);
        Some((questions, errors))
    }

    pub(super) fn check(&mut self, cfg: &SpeedHudConfig, owner: &Identity, now: Instant) {
        let Some(locale) = cfg.live_task_alerts.as_deref() else {
            if self.checked.is_some() {
                *self = Self::default();
            }
            return;
        };
        let snapshot = {
            let lock = CACHE.lock().unwrap_or_else(|e| e.into_inner());
            board(cfg, owner, lock.as_ref(), now)
        };
        if let Some((waiting, errors)) = self.change(snapshot, now) {
            // Keep device labels and task content off the lock screen.
            let message = if locale == "en" {
                format!("Remote tasks · Waiting +{waiting} · Errors +{errors}. Check Task Center.")
            } else {
                format!("远端任务 · 等待回答 +{waiting} · 出错 +{errors}。请在任务中心查看。")
            };
            crate::notify("AgentHUD".into(), message);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::{Counts, RemoteTask};
    use super::*;

    fn snapshot(values: &[(u8, u8)]) -> TaskBoard {
        TaskBoard {
            status: "ws",
            devices: values
                .iter()
                .enumerate()
                .map(|(id, &(waiting, errors))| RemoteTask {
                    id: id.to_string(),
                    name: "local label".to_string(),
                    sessions: 0,
                    streams: 0,
                    task_counts: Counts {
                        waiting,
                        errors,
                        ..Default::default()
                    },
                })
                .collect(),
        }
    }

    #[test]
    fn coalesces_devices_keeps_only_live_deltas_and_ignores_reconnect() {
        let mut alerts = Alerts::default();
        let now = Instant::now();
        let mut tick = |sec, values: &[(u8, u8)]| {
            alerts.change(snapshot(values), now + Duration::from_secs(sec))
        };
        assert_eq!(tick(0, &[(3, 0), (0, 0)]), None);
        assert_eq!(tick(1, &[(4, 0), (0, 2)]), Some((1, 2)));
        assert_eq!(tick(2, &[(4, 0), (0, 2)]), None);
        assert_eq!(tick(3, &[(5, 0), (0, 3)]), None);
        for i in 4..61 {
            assert_eq!(tick(i, &[(4, 0), (0, 3)]), None);
        }
        assert_eq!(tick(61, &[(4, 0), (0, 3)]), Some((0, 1)));
        assert_eq!(tick(62, &[]), None);
        assert_eq!(tick(63, &[(8, 6)]), None);
        assert_eq!(tick(150, &[(9, 9)]), None);
        assert_eq!(tick(151, &[(9, 10)]), Some((0, 1)));
    }

    #[test]
    fn default_off_and_parent_toggle_clears_opt_in() {
        let mut cfg: SpeedHudConfig =
            serde_json::from_str(r#"{"liveSync":true,"liveTasks":true}"#).unwrap();
        assert!(cfg.live_task_alerts.is_none());
        cfg.live_task_alerts = Some("en".into());
        assert_eq!(
            cfg.clone().clamped().live_task_alerts.as_deref(),
            Some("en")
        );
        cfg.live_tasks = false;
        assert!(cfg.clamped().live_task_alerts.is_none());
    }
}
