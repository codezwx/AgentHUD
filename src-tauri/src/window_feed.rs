//! Per-window polling. Visibility changes wake the worker without periodic idle checks.
use std::sync::{Condvar, Mutex};
use std::thread::{self, JoinHandle};
use std::time::Duration;

pub(crate) struct WindowFeed {
    state: Mutex<State>,
    wake: Condvar,
}

struct State {
    worker: Option<JoinHandle<()>>,
    enabled: bool,
    visible: bool,
    revision: u64,
}

impl WindowFeed {
    pub const fn new() -> Self {
        Self {
            state: Mutex::new(State {
                worker: None,
                enabled: false,
                visible: false,
                revision: 0,
            }),
            wake: Condvar::new(),
        }
    }

    pub fn start<F, T>(&'static self, name: &str, interval: Duration, make_tick: F)
    where
        F: Fn() -> T + Send + 'static,
        T: FnMut(),
    {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        state.enabled = true;
        if state.worker.as_ref().is_some_and(|h| !h.is_finished()) {
            self.wake.notify_one();
            return;
        }
        state.worker = thread::Builder::new()
            .name(name.into())
            .spawn(move || {
                let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
                loop {
                    while state.enabled && !state.visible {
                        state = self.wake.wait(state).unwrap_or_else(|e| e.into_inner());
                    }
                    if !state.enabled {
                        // A concurrent restart must either reuse this worker or see an empty slot.
                        state.worker = None;
                        return;
                    }
                    let revision = state.revision;
                    drop(state);
                    let mut tick = make_tick();
                    loop {
                        tick();
                        state = self.state.lock().unwrap_or_else(|e| e.into_inner());
                        (state, _) = self.wake.wait_timeout_while(state, interval, |s| {
                            s.enabled && s.visible && s.revision == revision
                        }).unwrap_or_else(|e| e.into_inner());
                        if !state.enabled || !state.visible || state.revision != revision {
                            break;
                        }
                        drop(state);
                    }
                    // The old snapshot and file cursors drop here before waiting for a new page.
                }
            })
            .ok();
    }

    pub fn stop(&self) {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        state.enabled = false;
        state.visible = false;
        state.revision = state.revision.wrapping_add(1);
        self.wake.notify_one();
    }

    pub fn visible(&self, visible: bool) {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        state.visible = visible;
        // Also reset on a reload where no hidden event reached the previous page.
        state.revision = state.revision.wrapping_add(1);
        self.wake.notify_one();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    #[test]
    fn hidden_waits_and_rapid_reopen_refreshes_once() {
        static FEED: WindowFeed = WindowFeed::new();
        let (tx, rx) = mpsc::channel();
        let start = || {
            let tx = tx.clone();
            FEED.start("fixture", Duration::from_secs(60), move || {
                let tx = tx.clone();
                let mut count = 0;
                move || {
                    count += 1;
                    tx.send(count).unwrap();
                }
            });
        };
        start();
        assert!(rx.recv_timeout(Duration::from_millis(40)).is_err());
        FEED.visible(true);
        assert_eq!(rx.recv_timeout(Duration::from_secs(2)), Ok(1));
        start();
        assert!(rx.recv_timeout(Duration::from_millis(40)).is_err());
        FEED.visible(false);
        FEED.visible(true);
        assert_eq!(rx.recv_timeout(Duration::from_secs(2)), Ok(1));
        for _ in 0..20 {
            FEED.stop();
            start();
            FEED.visible(true);
            assert_eq!(rx.recv_timeout(Duration::from_secs(2)), Ok(1));
        }
        FEED.stop();
        FEED.stop();
        assert!(rx.recv_timeout(Duration::from_millis(40)).is_err());
    }
}
