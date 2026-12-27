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
    #[serde(default)]
    spike: bool,
}

impl Rule {
    fn key(&self) -> String {
        crate::session_inspect::task_key(
            &format!("budget-{}-{}", self.cycle, self.currency),
            std::path::Path::new(&self.path),
        )
    }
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
    #[serde(default)]
    spike: Option<Spike>,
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
                        spike: None,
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
pub(crate) async fn sync_budget_alerts(
    rules: Vec<Rule>,
    english: bool,
) -> Result<Vec<String>, String> {
    if !rules.iter().all(Rule::valid) {
        return Err("invalid rule".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let mut state = monitor().lock().unwrap_or_else(|e| e.into_inner());
        let keys = rules.iter().map(Rule::key).collect();
        if rules.is_empty() && state.config.entries.is_empty() {
            return Ok(keys);
        }
        let next = state.config.update(rules, english);
        if state.config == next {
            return Ok(keys);
        }
        next.save().map_err(|_| "storage".to_string())?;
        state.config = next;
        state.revision += 1;
        state.last = None;
        Ok(keys)
    })
    .await
    .map_err(|_| "worker".to_string())?
}

#[derive(Default, Clone)]
struct Spend {
    usd: f64,
    cny: f64,
    missing: i64,
    models: HashMap<String, f64>,
    agents: f64,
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
        if root != i {
            value.agents += row.cost_usd;
        }
        for model in &row.task_models {
            *value.models.entry(model.model_id.clone()).or_default() += model.cost_usd;
        }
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

#[derive(Clone, Serialize, Deserialize, PartialEq, Debug)]
pub(crate) struct Spike {
    start: i64,
    at: i64,
    amount: f64,
    average: f64,
    samples: usize,
    agent_delta: f64,
    top_models: Vec<(String, f64)>,
}

// Compare the same wall clock time in each local day. Skip missing DST
// times and never include a later request from a historical afternoon.
fn prior_windows(now: i64) -> Vec<(i64, i64)> {
    use crate::local_day::{local_datetime_ms, local_day_start_on_date, local_naive_at};
    let Some(current) = local_naive_at(now) else {
        return vec![];
    };
    (1..=7)
        .filter_map(|n| {
            let date = current.date().checked_sub_days(chrono::Days::new(n))?;
            let from = local_day_start_on_date(date)?;
            let to = local_datetime_ms(date.and_time(current.time()))?;
            (from < to && to < now).then_some((from, to))
        })
        .collect()
}

fn compare(
    today: &Spend,
    history: &[&Spend],
    start: i64,
    now: i64,
    cny_rate: Option<f64>,
) -> Option<Spike> {
    let fx = cny_rate.unwrap_or(1.);
    if today.missing > 0
        || history.len() < 3
        || history.iter().any(|v| v.missing > 0)
        || !fx.is_finite()
        || fx <= 0.0
    {
        return None;
    }
    let samples = history.len();
    let mean = |sum: f64| sum * fx / samples as f64;
    let average = mean(history.iter().map(|v| v.usd).sum());
    let amount = today.usd * fx;
    let min_delta = if cny_rate.is_none() { 1.0 } else { 7.0 };
    if average <= 0.0 || amount < 2.0 * average || amount - average < min_delta {
        return None;
    }
    let mut top_models: Vec<_> = today
        .models
        .iter()
        .filter_map(|(model, cost)| {
            let prior = mean(history.iter().filter_map(|v| v.models.get(model)).sum());
            let diff = cost * fx - prior;
            (diff > 0.0 && !model.is_empty()).then(|| (model.clone(), diff))
        })
        .collect();
    top_models.sort_by(|a, b| b.1.total_cmp(&a.1).then(a.0.cmp(&b.0)));
    top_models.truncate(3);
    Some(Spike {
        start,
        at: now,
        amount,
        average,
        samples,
        top_models,
        agent_delta: today.agents * fx - mean(history.iter().map(|v| v.agents).sum()),
    })
}

fn eligible(entry: &Entry, today: &Spend, start: i64) -> bool {
    entry.rule.spike
        && entry.rule.cycle == "day"
        && today.missing == 0
        && (if entry.rule.currency == "usd" {
            today.usd >= 1.0
        } else {
            today.cny >= 7.0
        })
        && entry.spike.as_ref().is_none_or(|s| s.start != start)
}

#[tauri::command]
pub(crate) fn get_budget_spikes() -> Vec<(String, String, Spike)> {
    let Ok(start) = budget_start(now_ms(), false) else {
        return vec![];
    };
    let state = monitor().lock().unwrap_or_else(|e| e.into_inner());
    state
        .config
        .entries
        .iter()
        .filter_map(|e| {
            let spike = e.spike.as_ref().filter(|s| s.start == start)?;
            Some((e.rule.path.clone(), e.rule.currency.clone(), spike.clone()))
        })
        .collect()
}

fn evaluate(config: &mut Config) -> Result<Vec<(String, String, String)>, String> {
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
        let check_spikes = !month
            && config.entries.iter().any(|e| {
                projects
                    .get(&e.rule.path)
                    .is_some_and(|today| eligible(e, today, start))
            });
        let history = if check_spikes {
            // Compute at most seven shared ledgers regardless of project count.
            // A comparison failure must not block ordinary budget alerts.
            prior_windows(now)
                .into_iter()
                .map(|(from, to)| {
                    period(from, to, &mut prices, fx, false, false).map(|p| totals(&p.sessions))
                })
                .collect::<Result<Vec<_>, _>>()
                .unwrap_or_default()
        } else {
            vec![]
        };
        for entry in config.entries.iter_mut().filter(|e| e.rule.cycle == cycle) {
            let Some(path) = crate::projects::normalize_cwd(&entry.rule.path) else {
                continue;
            };
            let Some(spend) = projects.get(&path) else {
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
            if eligible(entry, spend, start) {
                let prior: Vec<_> = history.iter().filter_map(|day| day.get(&path)).collect();
                if let Some(spike) =
                    compare(spend, &prior, start, now, (unit == "CNY").then_some(fx))
                {
                    let title = if config.english {
                        "Spending spike"
                    } else {
                        "今日估算费用突增"
                    };
                    let avg = if config.english {
                        "same-time average"
                    } else {
                        "同时段均值"
                    };
                    messages.push((
                        entry.rule.key(),
                        format!("AgentHUD · {title}"),
                        format!(
                            "{name} · {:.2} {unit} · {avg} {:.2} · {:.1}×",
                            spike.amount,
                            spike.average,
                            spike.amount / spike.average
                        ),
                    ));
                    entry.spike = Some(spike);
                }
            }
            let Some(percent) = threshold(entry, start, spend) else {
                continue;
            };
            let estimate = match (config.english, spend.missing > 0) {
                (true, true) => "Partial estimate",
                (true, false) => "Estimate",
                (false, true) => "已计价部分估算",
                (false, false) => "估算",
            };
            messages.push((
                entry.rule.key(),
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
        for (key, title, body) in messages {
            crate::island::notify::budget_alert(key, &title, &body);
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
            spike: false,
        }
    }

    #[test]
    fn thresholds_survive_restart_and_rearm_on_period_or_rule_change() {
        let mut cfg = Config::default().update(vec![rule(), rule()], false);
        assert_eq!(rule().key(), rule().key());
        assert_ne!(
            rule().key(),
            Rule {
                cycle: "month".into(),
                ..rule()
            }
            .key()
        );
        assert_eq!(rule().key().len(), 16);
        assert_eq!(cfg.entries.len(), 1);
        let mut spend = Spend {
            usd: 6.99,
            cny: 70.,
            missing: 0,
            ..Default::default()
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
    fn same_time_spikes_skip_missing_prices_and_small_samples() {
        let now = 1_750_000_000_000;
        let windows = prior_windows(now);
        assert_eq!(windows.len(), 7);
        for (from, to) in windows {
            assert!(from < to && to < now);
            assert_eq!(
                crate::local_day::local_naive_at(to).unwrap().time(),
                crate::local_day::local_naive_at(now).unwrap().time()
            );
        }
        let prev = Spend {
            usd: 2.,
            agents: 0.5,
            models: HashMap::from([("a".into(), 1.)]),
            ..Default::default()
        };
        let mut today = Spend {
            usd: 4.,
            cny: 28.,
            agents: 1.5,
            models: HashMap::from([("a".into(), 3.)]),
            ..Default::default()
        };
        let baseline = [&prev, &prev, &prev];
        assert!(compare(&today, &baseline[..2], 1, now, None).is_none());
        let spike = compare(&today, &baseline, 1, now, Some(7.)).unwrap();
        assert_eq!(
            (spike.amount, spike.average, spike.agent_delta),
            (28., 14., 7.)
        );
        assert_eq!(spike.top_models[0].1, 14.);
        let mut entry = Entry {
            rule: Rule {
                spike: true,
                ..rule()
            },
            start: 0,
            level: 0,
            spike: None,
        };
        assert!(eligible(&entry, &today, 1));
        entry.spike = Some(spike);
        assert!(!eligible(&entry, &today, 1));
        assert!(eligible(&entry, &today, 2));
        today.missing = 1;
        assert!(compare(&today, &baseline, 1, now, None).is_none());
        today.missing = 0;
        today.usd = 3.99;
        assert!(compare(&today, &baseline, 1, now, None).is_none());
        let small = Spend {
            usd: 0.2,
            ..Default::default()
        };
        today.usd = 0.8;
        assert!(compare(&today, &[&small; 3], 1, now, None).is_none());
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
