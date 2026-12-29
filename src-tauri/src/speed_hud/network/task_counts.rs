use serde::{Deserialize, Serialize};
use std::sync::mpsc::{self, Receiver, TryRecvError};
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
pub(crate) struct Counts {
    pub(super) waiting: u8,
    pub(super) errors: u8,
    pub(super) done: u8,
    pub(super) interrupted: u8,
}

impl Counts {
    pub(super) fn valid(&self) -> bool {
        [self.waiting, self.errors, self.done, self.interrupted]
            .into_iter()
            .map(u16::from)
            .sum::<u16>()
            <= 32
    }
    fn summarize(values: &[&str]) -> Self {
        let mut result = Self::default();
        for value in values.iter().take(32) {
            match *value {
                "waiting" => result.waiting += 1,
                "error" => result.errors += 1,
                "done" => result.done += 1,
                "interrupted" => result.interrupted += 1,
                _ => {}
            }
        }
        result
    }
}

// Use exactly the same sources and five-minute window for the opt-in preview
// and the sender. A cold monitor is distinct from four observed zero counts.
fn read_counts() -> Option<Counts> {
    let paths = super::super::live::task_paths();
    if paths.is_empty() {
        return None;
    }
    let states = crate::session_inspect::center::recent_states(
        &paths,
        chrono::Utc::now().timestamp_millis(),
    );
    Some(Counts::summarize(&states))
}

#[tauri::command]
pub(crate) async fn preview_task_counts() -> Result<Option<Counts>, ()> {
    tauri::async_runtime::spawn_blocking(|| {
        // Refresh local sources even when the HUD and live exchange are off.
        let _ = super::super::local_snapshot();
        read_counts()
    })
    .await
    .map_err(|_| ())
}

// The speed exchange must not block on log tails. At most one pending read,
// with no paths or event identifiers retained by the network worker.
#[derive(Default)]
pub(super) struct Probe {
    last: Option<Instant>,
    pending: Option<Receiver<Counts>>,
    ready: Option<Counts>,
}

impl Probe {
    pub(super) fn sample(&mut self, enabled: bool, now: Instant) -> Option<Counts> {
        if !enabled {
            *self = Self::default();
            return None;
        }
        if let Some(rx) = &self.pending {
            match rx.try_recv() {
                Ok(counts) => {
                    self.ready = Some(counts);
                    self.pending = None;
                }
                Err(TryRecvError::Disconnected) => {
                    self.pending = None;
                    self.ready = None;
                }
                Err(TryRecvError::Empty) => {}
            }
        }
        let elapsed = self.last.map(|at| now.saturating_duration_since(at));
        if elapsed.is_some_and(|age| age >= Duration::from_secs(15)) {
            self.ready = None;
        }
        if self.pending.is_none() && elapsed.is_none_or(|age| age >= Duration::from_secs(5)) {
            self.last = Some(now);
            let (tx, rx) = mpsc::channel();
            self.pending = Some(rx);
            tauri::async_runtime::spawn_blocking(move || {
                let _ = tx.send(read_counts().unwrap_or_default());
            });
        }
        self.ready
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "read local task state only, no publishing"]
    fn registered_local_preview() {
        let before = super::super::super::load_speed_hud_config();
        let counts = tauri::async_runtime::block_on(preview_task_counts()).unwrap();
        if let Some(counts) = counts {
            assert!(counts.valid());
            assert_eq!(serde_json::to_value(counts).unwrap().as_object().unwrap().len(), 4);
        }
        let after = super::super::super::load_speed_hud_config();
        assert_eq!(
            (before.live_sync, before.live_tasks, before.live_task_details),
            (after.live_sync, after.live_tasks, after.live_task_details)
        );
        println!("Local preview available: {}, settings unchanged", counts.is_some());
    }

    #[test]
    fn only_counts_leave_probe_and_disable_discards_pending_work() {
        let counts = Counts::summarize(&[
            "done",
            "waiting",
            "error",
            "interrupted",
            "error",
            "unknown",
        ]);
        assert_eq!(
            serde_json::to_value(counts).unwrap(),
            serde_json::json!({"done":1,"waiting":1,"errors":2,"interrupted":1})
        );
        assert_eq!(Counts::summarize(&["done"; 40]).done, 32);
        assert!(!Counts {
            done: 255,
            ..counts
        }
        .valid());
        let now = Instant::now();
        let (tx, rx) = mpsc::channel();
        let mut probe = Probe {
            last: Some(now),
            pending: Some(rx),
            ready: None,
        };
        tx.send(counts).unwrap();
        assert_eq!(probe.sample(true, now), Some(counts));
        assert_eq!(probe.sample(false, now), None);
        assert!(probe.ready.is_none() && probe.pending.is_none());
    }
}
