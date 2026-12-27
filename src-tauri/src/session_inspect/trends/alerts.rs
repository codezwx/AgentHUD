//! Optional project alerts share the quota reminder clock. No WebView or
//! network access is needed. Persist only opted-in rules and sent thresholds.
use super::*;
use serde::Deserialize;
use std::{
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};

#[derive(Clone, Serialize, Deserialize, PartialEq)]
pub(crate) struct Rule {
    path: String,
    cycle: String,
    currency: String,
    limit: f64,
    warn: u8,
}

impl Rule {
    fn valid(&self) -> bool {
        !self.path.trim().is_empty()
            && matches!(self.cycle.as_str(), "day" | "month")
            && matches!(self.currency.as_str(), "usd" | "cny")
            && (0.01..=1e12).contains(&self.limit)
            && (1..100).contains(&self.warn)
    }
}

#[derive(Clone, Serialize, Deserialize, PartialEq)]
struct Entry {
    rule: Rule,
    start: i64,
    level: u8,
}

#[derive(Default, Clone, Serialize, Deserialize, PartialEq)]
struct Config {
    english: bool,
    entries: Vec<Entry>,
}

impl Config {
    fn update(&self, rules: Vec<Rule>, english: bool) -> Self {
        let mut entries: Vec<Entry> = vec![];
        for rule in rules {
            if entries.iter().any(|e| e.rule == rule) {
                continue;
            }
            entries.push(
                self.entries
                    .iter()
                    .find(|e| e.rule == rule)
                    .cloned()
                    .unwrap_or(Entry {
                        rule,
                        start: 0,
                        level: 0,
                    }),
            );
        }
        Self { english, entries }
    }

    fn save(&self) -> Result<(), String> {
        let dir = crate::pricing::config_dir()?;
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        crate::provider_credentials::atomic_write(
            &dir.join("project-alerts.json"),
            &serde_json::to_string(self).map_err(|e| e.to_string())?,
        )
    }
}

#[derive(Default)]
struct Monitor {
    config: Config,
    revision: u64,
    running: bool,
    last: Option<Instant>,
}

fn monitor() -> &'static Mutex<Monitor> {
    static CELL: OnceLock<Mutex<Monitor>> = OnceLock::new();
    CELL.get_or_init(|| {
        let config = crate::pricing::config_dir()
            .ok()
            .and_then(|dir| std::fs::read(dir.join("project-alerts.json")).ok())
            .and_then(|data| serde_json::from_slice::<Config>(&data).ok())
            .filter(|c| c.entries.iter().all(|e| e.rule.valid()))
            .unwrap_or_default();
        Mutex::new(Monitor {
            config,
            ..Default::default()
        })
    })
}

#[tauri::command]
pub(crate) async fn sync_budget_alerts(rules: Vec<Rule>, english: bool) -> Result<(), String> {
    if !rules.iter().all(Rule::valid) {
        return Err("invalid rule".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let mut state = monitor().lock().unwrap_or_else(|e| e.into_inner());
        if rules.is_empty() && state.config.entries.is_empty() {
            return Ok(());
        }
        let next = state.config.update(rules, english);
        if state.config == next {
            return Ok(());
        }
        next.save().map_err(|_| "storage".to_string())?;
        state.config = next;
        state.revision += 1;
        state.last = None;
        Ok(())
    })
    .await
    .map_err(|_| "worker".to_string())?
}

#[derive(Default)]
struct Spend {
    usd: f64,
    cny: f64,
    missing: i64,
}

// Same ownership as groupTasks: IDs are source-scoped, orphaned sessions
// stay independent, and a cycle and all its dependants each stand alone.
fn totals(rows: &[LiveSession]) -> HashMap<String, Spend> {
    let ids: HashMap<_, _> = rows
        .iter()
        .enumerate()
        .map(|(i, s)| ((s.source.as_str(), s.session_id.as_str()), i))
        .collect();
    let mut result: HashMap<String, Spend> = HashMap::new();
    let mut owners = vec![None; rows.len()];
    let mut chain = vec![];
    for (i, row) in rows.iter().enumerate() {
        let mut current = i;
        let owner = loop {
            if let Some(root) = owners[current] {
                break root;
            }
            owners[current] = Some(usize::MAX);
            chain.push(current);
            let s = &rows[current];
            let parent = s
                .parent_session_id
                .as_deref()
                .filter(|_| !s.parent_missing)
                .and_then(|id| ids.get(&(s.source.as_str(), id)));
            if let Some(parent) = parent {
                current = *parent;
            } else {
                break current;
            }
        };
        for id in chain.drain(..) {
            owners[id] = Some(owner);
        }
        let root = if owner == usize::MAX { i } else { owner };
        let Some(project) = rows[root]
            .project
            .as_deref()
            .and_then(crate::projects::normalize_cwd)
        else {
            continue;
        };
        let value = result.entry(project).or_default();
        value.usd += row.cost_usd;
        value.cny += row.cost_cny;
        value.missing += row.unpriced_requests;
    }
    result
}

fn threshold(entry: &mut Entry, start: i64, spend: &Spend) -> Option<u8> {
    let amount = if entry.rule.currency == "usd" {
        spend.usd
    } else {
        spend.cny
    };
    let ratio = amount / entry.rule.limit;
    let level = if ratio >= 1.0 - 1e-12 {
        2
    } else if ratio >= entry.rule.warn as f64 / 100.0 - 1e-12 {
        1
    } else {
        0
    };
    if level == 0 || (entry.start == start && entry.level >= level) {
        return None;
    }
    entry.start = start;
    entry.level = level;
    Some(if level == 2 { 100 } else { entry.rule.warn })
}

fn evaluate(config: &mut Config) -> Result<Vec<(String, String)>, String> {
    if !crate::codex::session_roots().is_empty() {
        crate::codex::import_incremental()?;
    }
    if !crate::claude::project_roots().is_empty() {
        crate::claude::import_incremental()?;
    }
    let now = now_ms();
    let pricing = crate::load_pricing()?;
    let mut prices = SessionPrices::new(&pricing.usd);
    let fx = crate::load_fx_rate();
    let mut messages = vec![];
    for (month, cycle) in [(false, "day"), (true, "month")] {
        if !config.entries.iter().any(|e| e.rule.cycle == cycle) {
            continue;
        }
        let start = budget_start(now, month)?;
        let ledger = period(start, now, &mut prices, fx, false, false)?;
        let projects = totals(&ledger.sessions);
        for entry in config.entries.iter_mut().filter(|e| e.rule.cycle == cycle) {
            let Some(path) = crate::projects::normalize_cwd(&entry.rule.path) else {
                continue;
            };
            let Some(spend) = projects.get(&path) else {
                continue;
            };
            let Some(percent) = threshold(entry, start, spend) else {
                continue;
            };
            let label = match (config.english, month) {
                (true, true) => "Monthly budget",
                (true, false) => "Daily budget",
                (false, true) => "月预算",
                (false, false) => "日预算",
            };
            let name: String = path
                .rsplit('/')
                .next()
                .unwrap_or("")
                .chars()
                .filter(|c| c.is_alphanumeric() || matches!(c, '-' | '_' | '.' | ' '))
                .take(48)
                .collect();
            let amount = if entry.rule.currency == "usd" {
                spend.usd
            } else {
                spend.cny
            };
            let unit = entry.rule.currency.to_uppercase();
            let estimate = match (config.english, spend.missing > 0) {
                (true, true) => "Partial estimate",
                (true, false) => "Estimate",
                (false, true) => "已计价部分估算",
                (false, false) => "估算",
            };
            messages.push((
                format!("AgentHUD · {label} ≥ {percent}%"),
                format!(
                    "{name} · {estimate} {amount:.2} / {:.2} {unit}",
                    entry.rule.limit
                ),
            ));
        }
    }
    Ok(messages)
}

pub(crate) fn tick() {
    let mut state = monitor().lock().unwrap_or_else(|e| e.into_inner());
    if state.running
        || state.config.entries.is_empty()
        || state
            .last
            .is_some_and(|t| t.elapsed() < Duration::from_secs(300))
    {
        return;
    }
    state.running = true;
    state.last = Some(Instant::now());
    let revision = state.revision;
    let mut next = state.config.clone();
    drop(state);
    tauri::async_runtime::spawn_blocking(move || {
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| evaluate(&mut next)));
        let mut state = monitor().lock().unwrap_or_else(|e| e.into_inner());
        state.running = false;
        if revision != state.revision {
            return;
        }
        let Ok(Ok(messages)) = result else { return };
        if messages.is_empty() || next.save().is_err() {
            return;
        }
        state.config = next;
        drop(state);
        for (title, body) in messages {
            crate::notify(title, body);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    fn rule() -> Rule {
        Rule {
            path: "/app".into(),
            cycle: "day".into(),
            currency: "usd".into(),
            limit: 10.0,
            warn: 70,
        }
    }

    #[test]
    fn thresholds_survive_restart_and_rearm_on_period_or_rule_change() {
        let mut cfg = Config::default().update(vec![rule(), rule()], false);
        assert_eq!(cfg.entries.len(), 1);
        let mut spend = Spend {
            usd: 6.99,
            cny: 70.,
            missing: 0,
        };
        assert_eq!(threshold(&mut cfg.entries[0], 100, &spend), None);
        spend.usd = 7.;
        assert_eq!(threshold(&mut cfg.entries[0], 100, &spend), Some(70));
        let saved: Config = serde_json::from_str(&serde_json::to_string(&cfg).unwrap()).unwrap();
        let mut cfg = saved.update(vec![rule()], true);
        assert_eq!(threshold(&mut cfg.entries[0], 100, &spend), None);
        spend.usd = 11.;
        assert_eq!(threshold(&mut cfg.entries[0], 100, &spend), Some(100));
        spend.usd = 8.;
        assert_eq!(threshold(&mut cfg.entries[0], 100, &spend), None);
        assert_eq!(threshold(&mut cfg.entries[0], 101, &spend), Some(70));
        let mut updated = cfg.update(
            vec![Rule {
                currency: "cny".into(),
                ..rule()
            }],
            true,
        );
        assert_eq!(threshold(&mut updated.entries[0], 101, &spend), Some(100));
        assert!(updated.update(vec![], false).entries.is_empty());
        assert!(!Rule { warn: 0, ..rule() }.valid());
        assert!(!Rule {
            limit: f64::NAN,
            ..rule()
        }
        .valid());
    }

    #[test]
    fn grouping_respects_source_orphans_and_cycles() {
        let mut rows = vec![];
        for (src, id, parent) in [
            ("codex", "child", "root"),
            ("codex", "root", ""),
            ("claude", "root", ""),
            ("codex", "a", "b"),
            ("codex", "b", "a"),
            ("codex", "c", "b"),
            ("codex", "d", "gone"),
        ] {
            let mut row = aggregate(
                src,
                id,
                &[],
                &mut SessionPrices::new(&BTreeMap::new()),
                7.,
                1,
                &Default::default(),
                true,
                false,
            );
            row.project = Some(format!("/{src}/{id}"));
            row.parent_session_id = (!parent.is_empty()).then(|| parent.into());
            row.cost_usd = 1.;
            rows.push(row);
        }
        let result = totals(&rows);
        assert_eq!(result.len(), 6);
        assert_eq!(result["/codex/root"].usd, 2.);
        for key in [
            "/claude/root",
            "/codex/a",
            "/codex/b",
            "/codex/c",
            "/codex/d",
        ] {
            assert_eq!(result[key].usd, 1.);
        }
    }
}
