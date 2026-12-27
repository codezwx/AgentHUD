use serde::{Deserialize, Serialize};
use std::sync::mpsc::{self, Receiver, TryRecvError};
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
pub(super) struct Counts {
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
                let paths = super::super::live::task_paths();
                let states = crate::session_inspect::center::recent_states(
                    &paths,
                    chrono::Utc::now().timestamp_millis(),
                );
                let _ = tx.send(Counts::summarize(&states));
            });
        }
        self.ready
    }
}

#[cfg(test)]
mod tests {
    use super::*;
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
