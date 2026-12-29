//! On-demand comparison of adjacent, half-open windows in the indexed task ledger.
use super::*;
use crate::local_day::{day_bucket_start, next_day_bucket_start};
pub(crate) mod alerts;

#[derive(Clone, Default, Serialize)]
pub(super) struct Day {
    start: i64,
    pub(super) end: i64,
    usd: f64,
    cny: f64,
    requests: i64,
    missing: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    project: Option<String>,
}

impl Day {
    pub(super) fn add(&mut self, usd: f64, fx: f64, missing: i64) {
        self.usd += usd;
        self.cny = self.usd * fx;
        self.requests += 1;
        self.missing += missing;
    }
}

fn days(from: i64, to: i64) -> Result<Vec<Day>, String> {
    let mut start = from;
    let mut result = Vec::new();
    while start < to {
        let end = day_bucket_start(start)
            .and_then(next_day_bucket_start)
            .filter(|&next| next > start)
            .ok_or("Invalid local day")?
            .min(to);
        result.push(Day {
            start,
            end,
            ..Default::default()
        });
        start = end;
    }
    Ok(result)
}

#[derive(Serialize)]
pub(crate) struct Period {
    from: i64,
    to: i64,
    days: Vec<Day>,
    sessions: Vec<LiveSession>,
    daily: Vec<Vec<Day>>,
}

// Keep each day's last recorded project so a later move cannot change earlier forecasts.
fn record_projects(rows: &[RequestLogRow], bins: &mut [Day]) {
    for row in rows.iter().rev() {
        if let Some(path) = row.project.as_ref().filter(|p| !p.is_empty()) {
            let index = bins.partition_point(|day| day.end <= row.started_at);
            if let Some(day) = bins.get_mut(index) {
                day.project.get_or_insert_with(|| path.clone());
            }
        }
    }
}

fn period(
    from: i64,
    to: i64,
    prices: &mut SessionPrices<'_>,
    fx: f64,
    include_days: bool,
    replay: bool,
) -> Result<Period, String> {
    period_with_minutes(from, to, prices, fx, include_days, replay, None)
}

fn period_with_minutes(
    from: i64, to: i64, prices: &mut SessionPrices<'_>, fx: f64,
    include_days: bool, replay: bool, mut active: Option<&mut Vec<Vec<i64>>>,
) -> Result<Period, String> {
    // Resolve local day boundaries once for all sessions, including DST transitions.
    let calendar = if include_days {
        days(from, to)?
    } else {
        Vec::new()
    };
    let mut sessions = Vec::new();
    let mut daily = Vec::new();
    for source in ["codex", "claude"] {
        let Some(conn) = open_source(source)? else {
            continue;
        };
        let groups = session_groups(&conn, source, from, to, &mut HashMap::new())?;
        if groups.is_empty() {
            continue;
        }
        let (mut titles, mut index) = if source == "codex" {
            let active = groups.keys().map(String::as_str).collect();
            let index = codex_metadata(&conn, &active, true).map_err(|e| e.to_string())?;
            (read_codex_titles(Some(&active)), index)
        } else {
            Default::default()
        };
        let mut meta = metadata::Metadata::load(&conn, source, from, to);
        let start = sessions.len();
        for (id, mut rows) in groups {
            if id.is_empty() {
                continue;
            }
            rows.sort_by_key(|row| row.started_at);
            if let Some(context) = index.contexts.remove(&id) {
                exclude_codex_replays(&mut rows, context);
            }
            if rows.is_empty() {
                continue;
            }
            if let Some(minutes) = active.as_mut() {
                let mut ticks: Vec<_> = rows.iter().map(|row| row.started_at / 60_000).collect();
                ticks.dedup();
                minutes.push(ticks);
            }
            let mut bins = calendar.clone();
            let mut session = aggregate_with_days(
                source,
                &id,
                &rows,
                prices,
                fx,
                to,
                &meta.background,
                true,
                false,
                &mut bins,
            );
            if replay {
                record_projects(&rows, &mut bins);
                bins.retain(|day| day.requests > 0);
                bins.shrink_to_fit();
                session.task_models.clear();
            }
            let info = meta.info(source, &id, &session.model_id);
            session.title = titles.remove(&id).or(info.title);
            session.project = session.project.or(info.project);
            // Only the model ledger and task identities are needed for trends.
            session.recent_requests = Arc::default();
            session.top_requests.clear();
            session.insights = None;
            sessions.push(session);
            if include_days {
                daily.push(bins);
            }
        }
        lineage::attach(&mut sessions[start..], &conn, source, index.paths);
    }
    Ok(Period {
        from,
        to,
        days: calendar,
        sessions,
        daily,
    })
}

#[tauri::command]
pub async fn get_project_trends(window_hours: i64, end_ms: i64) -> Result<[Period; 2], String> {
    tauri::async_runtime::spawn_blocking(move || {
        let span = clamp_window(Some(window_hours)) * 3_600_000;
        let end = end_ms.min(now_ms());
        if end < span * 2 {
            return Err("Invalid comparison period".into());
        }
        let pricing = crate::load_pricing()?;
        let mut prices = SessionPrices::new(&pricing.usd);
        let fx = crate::load_fx_rate();
        Ok([
            period(end - 2 * span, end - span, &mut prices, fx, true, false)?,
            period(end - span, end, &mut prices, fx, true, false)?,
        ])
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Serialize)]
pub(crate) struct Workload {
    period: Period,
    minutes: Vec<Vec<i64>>,
}

fn workload(span: u32, now: i64) -> Result<[Workload; 2], String> {
    use crate::local_day::local_day_start_days_ago;
    let (count, offset) = match span {
        0 => (1, 1), // yesterday
        1 | 7 | 30 => (span, 0),
        _ => return Err("Invalid workload period".into()),
    };
    let start = |n| local_day_start_days_ago(now, n);
    let middle = start(count + offset - 1);
    let end = if offset == 1 { start(0) } else { now };
    let pricing = crate::load_pricing()?;
    let mut prices = SessionPrices::new(&pricing.usd);
    let fx = crate::load_fx_rate();
    let mut read = |from, to, current| -> Result<Workload, String> {
        let mut minutes = Vec::new();
        let mut period = period_with_minutes(from, to, &mut prices, fx, current, false,
            current.then_some(&mut minutes))?;
        compact_budget_days(&mut period.daily);
        for session in &mut period.sessions {
            session.title = None;
            if !current { session.task_models.clear(); }
        }
        Ok(Workload { period, minutes })
    };
    Ok([read(start(2 * count + offset - 1), middle, false)?, read(middle, end, true)?])
}

#[tauri::command]
pub(crate) async fn get_project_workload(span: u32) -> Result<[Workload; 2], String> {
    tauri::async_runtime::spawn_blocking(move || workload(span, now_ms()))
        .await.map_err(|_| "workload unavailable")?
}

#[test]
#[ignore = "read-only local project totals"]
fn local_workload_totals() {
    for span in [0, 1, 7, 30] {
        let [previous, current] = workload(span, now_ms()).unwrap();
        let p = current.period;
        assert_eq!(previous.period.to, p.from);
        assert_eq!(p.sessions.len(), current.minutes.len());
        assert_eq!(p.days.len(), span.max(1) as usize);
        for ((s, days), minutes) in p.sessions.iter().zip(&p.daily).zip(&current.minutes) {
            assert_eq!(s.requests, days.iter().map(|d| d.requests).sum::<i64>());
            assert!(minutes.windows(2).all(|a| a[0] < a[1]));
        }
        println!("WORKLOAD {} {} {}", span, p.sessions.len(), p.sessions.iter().map(|s| s.requests).sum::<i64>());
    }
}

fn budget_start(now: i64, monthly: bool) -> Result<i64, String> {
    use chrono::Datelike;
    let date = crate::local_day::local_naive_at(now)
        .ok_or("Invalid local date")?
        .date();
    let start = if monthly {
        date.with_day(1).ok_or("Invalid month")?
    } else {
        date
    };
    crate::local_day::local_day_start_on_or_after_date(start)
        .ok_or_else(|| "Invalid budget period".into())
}

// Monthly budgets use timestamp-keyed daily costs. Omit idle bins from each session,
// retaining the shared calendar so idle days still contribute to the denominator.
fn compact_budget_days(daily: &mut [Vec<Day>]) {
    for bins in daily {
        bins.retain(|day| day.requests > 0);
        bins.shrink_to_fit();
    }
}

// Read each requested calendar window independently so lineage and project attribution
// use the same window as the corresponding task ledger. No imports or history writes.
#[tauri::command]
pub async fn get_project_budgets(
    daily: bool,
    monthly: bool,
) -> Result<[Option<Period>; 2], String> {
    tauri::async_runtime::spawn_blocking(move || {
        let end = now_ms();
        let pricing = crate::load_pricing()?;
        let mut prices = SessionPrices::new(&pricing.usd);
        let fx = crate::load_fx_rate();
        let mut load = |month| {
            let mut result = period(
                budget_start(end, month)?,
                end,
                &mut prices,
                fx,
                month,
                false,
            )?;
            compact_budget_days(&mut result.daily);
            Ok::<_, String>(result)
        };
        Ok([
            daily.then(|| load(false)).transpose()?,
            monthly.then(|| load(true)).transpose()?,
        ])
    })
    .await
    .map_err(|e| e.to_string())?
}

fn closed_month(now: i64, year: i32, month: u32) -> Result<(i64, i64), String> {
    use crate::local_day::{local_day_start_on_or_after_date, local_naive_at};
    use chrono::{Datelike, Months, NaiveDate};
    let current = local_naive_at(now)
        .and_then(|dt| dt.date().with_day(1))
        .ok_or("Invalid clock")?;
    let first = NaiveDate::from_ymd_opt(year, month, 1).ok_or("Invalid month")?;
    if first >= current || first < current - Months::new(12) {
        return Err("Select a completed month in the last year".into());
    }
    let start = |date| local_day_start_on_or_after_date(date).ok_or("Invalid month boundary");
    Ok((start(first)?, start(first + Months::new(1))?))
}

#[derive(Default, Serialize)]
pub(crate) struct MonthlyUsage {
    requests: usize,
    tokens: i64,
    usd: f64,
    cny: f64,
    missing: usize,
    active_days: usize,
    #[serde(skip)]
    dates: std::collections::HashSet<i64>,
}

impl MonthlyUsage {
    fn record(&mut self, row: &RequestLogRow, prices: &mut SessionPrices<'_>, fx: f64) {
        self.requests += 1;
        let tokens = agenthud_core::usage::total_tokens_of(
            &row.source, prompt_tokens(row), row.output_tokens, row.total_tokens,
        ).max(0);
        self.tokens = self.tokens.saturating_add(tokens);
        if let Some((amount, _)) = prices.cost(row) {
            self.usd += amount;
            self.cny = self.usd * fx;
        } else if tokens > 0 {
            self.missing += 1;
        }
        if let Some(date) = day_bucket_start(row.started_at) {
            self.dates.insert(date);
            self.active_days = self.dates.len();
        }
    }
}

/// Manual comparison against the existing local index only. No account attribution.
#[tauri::command]
pub async fn subscription_month(source: String, year: i32, month: u32) -> Result<MonthlyUsage, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if !SOURCES.contains(&source.as_str()) {
            return Err("Unknown source".to_owned());
        }
        use chrono::Datelike;
        let now = now_ms();
        let today = crate::local_day::local_naive_at(now).ok_or("Invalid clock")?.date();
        let (from, to) = if (year, month) == (today.year(), today.month()) {
            (crate::local_day::local_day_start_on_or_after_date(today.with_day(1).unwrap())
                .ok_or("Invalid month boundary")?, now)
        } else {
            closed_month(now, year, month)?
        };
        let mut usage = MonthlyUsage::default();
        let Some(conn) = open_source(&source)? else { return Ok(usage) };
        let pricing = crate::load_pricing()?;
        let mut prices = SessionPrices::new(&pricing.usd);
        let fx = crate::load_fx_rate();
        if source == "codex" {
            let groups = session_groups(&conn, &source, from, to, &mut HashMap::new())?;
            let active = groups.keys().map(String::as_str).collect();
            let mut index = codex_metadata(&conn, &active, false).map_err(|e| e.to_string())?;
            for (id, mut rows) in groups {
                if let Some(context) = index.contexts.remove(&id) {
                    rows.sort_by_key(|r| r.started_at);
                    exclude_codex_replays(&mut rows, context);
                }
                for row in &rows { usage.record(row, &mut prices, fx); }
            }
        } else {
            visit_log_rows(&conn, &source, from, to, None, -1, |row| {
                usage.record(&row, &mut prices, fx);
            })?;
        }
        Ok(usage)
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn get_budget_backtest(year: i32, month: u32) -> Result<Period, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (from, to) = closed_month(now_ms(), year, month)?;
        let pricing = crate::load_pricing()?;
        period(
            from,
            to,
            &mut SessionPrices::new(&pricing.usd),
            crate::load_fx_rate(),
            true,
            true,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Serialize)]
pub(crate) struct SpendEvidence {
    source: String,
    session_id: String,
    before: Vec<TaskModel>,
    current: Vec<TaskModel>,
    top: Vec<lineage::TaskRequest>,
    retried: Vec<lineage::TaskRequest>,
}

fn evidence_window(from: i64, to: i64, start: i64) -> Result<(i64, i64), String> {
    let calendar = days(from, to)?;
    let i = calendar
        .iter()
        .position(|d| d.start == start)
        .ok_or("Invalid evidence day")?;
    Ok((calendar[i.saturating_sub(7)].start, calendar[i].end))
}

// Sample requests only after computing full-window costs. A retry never adds a second charge.
fn spend_evidence(
    source: &str,
    id: &str,
    rows: &[RequestLogRow],
    start: i64,
    prices: &mut SessionPrices<'_>,
    fx: f64,
) -> SpendEvidence {
    let (past, today) = rows.split_at(rows.partition_point(|r| r.started_at < start));
    let mut summarize = |slice: &[RequestLogRow]| {
        (!slice.is_empty()).then(|| {
            aggregate(
                source,
                id,
                slice,
                prices,
                fx,
                start,
                &Default::default(),
                true,
                false,
            )
        })
    };
    let before = summarize(past).map(|s| s.task_models).unwrap_or_default();
    let (current, top) = summarize(today)
        .map(|s| (s.task_models, s.top_requests))
        .unwrap_or_default();
    let retried = today
        .iter()
        .rev()
        .filter(|row| row.retry_count > 0)
        .take(lineage::RECENT_LIMIT)
        .map(|r| lineage::task_request(r, prompt_tokens(r), prices.cost(r).map(|p| p.0), fx, None))
        .collect();
    SpendEvidence {
        source: source.into(),
        session_id: id.into(),
        before,
        current,
        top,
        retried,
    }
}

#[tauri::command]
pub async fn get_budget_spend_evidence(
    year: i32,
    month: u32,
    start: i64,
) -> Result<Vec<SpendEvidence>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (from, to) = closed_month(now_ms(), year, month)?;
        let (since, end) = evidence_window(from, to, start)?;
        let pricing = crate::load_pricing()?;
        let mut prices = SessionPrices::new(&pricing.usd);
        let fx = crate::load_fx_rate();
        let mut result = Vec::new();
        for source in ["codex", "claude"] {
            let Some(conn) = open_source(source)? else {
                continue;
            };
            let groups = session_groups(&conn, source, since, end, &mut HashMap::new())?;
            let mut index = if source == "codex" && !groups.is_empty() {
                let active = groups.keys().map(String::as_str).collect();
                codex_metadata(&conn, &active, false).map_err(|e| e.to_string())?
            } else {
                Default::default()
            };
            for (id, mut rows) in groups {
                if id.is_empty() {
                    continue;
                }
                rows.sort_by_key(|r| r.started_at);
                if let Some(context) = index.contexts.remove(&id) {
                    exclude_codex_replays(&mut rows, context);
                }
                if !rows.is_empty() {
                    result.push(spend_evidence(source, &id, &rows, start, &mut prices, fx));
                }
            }
        }
        Ok(result)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::super::tests::make_session_row;
    use super::*;

    #[test]
    fn attribution_includes_midnight_and_caps_evidence_not_ledger() {
        let start = day_bucket_start(1_750_000_000_000).unwrap();
        let end = next_day_bucket_start(start).unwrap();
        let first = crate::local_day::local_day_start_days_ago(start, 10);
        assert_eq!(
            evidence_window(first, end, start).unwrap(),
            (crate::local_day::local_day_start_days_ago(start, 7), end)
        );
        assert_eq!(evidence_window(first, end, first).unwrap().0, first);
        assert!(evidence_window(first, end, start + 1).is_err());
        let mut rows: Vec<_> = (-1..105)
            .map(|i| make_session_row("codex", start + i, 100, 50, 0, 10))
            .collect();
        for r in &mut rows {
            r.retry_count = 2;
        }
        let prices = BTreeMap::from([(
            "claude-sonnet".into(),
            ModelPrice {
                output: 10.0,
                ..Default::default()
            },
        )]);
        let result = spend_evidence(
            "codex",
            "s",
            &rows,
            start,
            &mut SessionPrices::new(&prices),
            7.0,
        );
        assert_eq!(result.before[0].requests, 1);
        assert_eq!(result.current[0].requests, 105);
        assert_eq!(result.current[0].retries, 210);
        assert!((result.current[0].cost_usd - result.before[0].cost_usd * 105.0).abs() < 1e-10);
        assert_eq!(result.top.len(), 3);
        assert_eq!(result.retried.len(), 100);
        assert_eq!(
            serde_json::to_value(result.retried).unwrap()[0]["ts"],
            start + 104
        );
    }

    #[test]
    #[ignore = "reads current local usage aggregates, no log contents"]
    fn local_subscription_month_totals() {
        use chrono::Datelike;
        let now = chrono::Local::now();
        for source in ["opencode", "codex", "claude"] {
            let usage = tauri::async_runtime::block_on(subscription_month(source.into(), now.year(), now.month())).ok().unwrap();
            assert!(usage.active_days <= now.day() as usize && usage.tokens >= 0 && usage.missing <= usage.requests);
            println!("LOCAL_USAGE {source} {}", serde_json::to_string(&usage).unwrap());
        }
    }

    #[test]
    fn subscription_totals_use_local_dates_and_track_unpriced_rows() {
        let start = day_bucket_start(now_ms()).unwrap();
        let prices = BTreeMap::from([("claude-sonnet".into(), ModelPrice {
            output: 10.0, ..Default::default()
        })]);
        let mut prices = SessionPrices::new(&prices);
        let mut usage = MonthlyUsage::default();
        let mut row = make_session_row("codex", start, 100, 50, 0, 10);
        usage.record(&row, &mut prices, 7.0);
        assert!(usage.usd > 0.0);
        assert_eq!(usage.cny, usage.usd * 7.0);
        row.model_id = "no-price".into();
        usage.record(&row, &mut prices, 7.0);
        row.started_at -= 1;
        usage.record(&row, &mut prices, 7.0);
        assert_eq!((usage.requests, usage.missing, usage.active_days), (3, 2, 2));
        assert!(usage.tokens > 0);
        assert!(serde_json::to_value(usage).unwrap().get("dates").is_none());
    }

    #[test]
    fn backtest_uses_closed_months_and_preserves_project_moves() {
        let now = crate::local_day::local_day_start_on_date(
            chrono::NaiveDate::from_ymd_opt(2025, 2, 5).unwrap(),
        )
        .unwrap();
        let (from, to) = closed_month(now, 2024, 2).unwrap();
        assert!(closed_month(now, 2024, 1).is_err());
        assert!(closed_month(now, 2025, 2).is_err());
        assert!(closed_month(now, 2025, 3).is_err());
        assert_eq!(
            closed_month(now, 2025, 1).unwrap().0,
            closed_month(now, 2024, 12).unwrap().1
        );
        let mut bins = days(from, to).unwrap();
        assert_eq!(bins.len(), 29);
        let mut rows = Vec::new();
        for (ts, path) in [(from, "a"), (from + 1, "b"), (bins[1].start, "c")] {
            let mut row = make_session_row("codex", ts, 1, 0, 0, 1);
            row.project = Some(path.into());
            rows.push(row);
        }
        record_projects(&rows, &mut bins);
        assert_eq!(bins[0].project.as_deref(), Some("b"));
        assert_eq!(bins[1].project.as_deref(), Some("c"));
        assert_eq!(bins[2].project, None);
    }

    #[test]
    fn budget_windows_reset_at_local_midnight_and_month_start() {
        use crate::local_day::local_day_start_on_date;
        let date = |year, month, day| {
            local_day_start_on_date(chrono::NaiveDate::from_ymd_opt(year, month, day).unwrap())
                .unwrap()
        };
        for (end, previous_day, previous_month) in [
            (date(2024, 3, 1), date(2024, 2, 29), date(2024, 2, 1)),
            (date(2025, 1, 1), date(2024, 12, 31), date(2024, 12, 1)),
        ] {
            assert_eq!(budget_start(end - 1, false).unwrap(), previous_day);
            assert_eq!(budget_start(end - 1, true).unwrap(), previous_month);
            assert_eq!(budget_start(end, false).unwrap(), end);
            assert_eq!(budget_start(end, true).unwrap(), end);
        }
    }

    #[test]
    fn budget_days_keep_free_requests_and_exact_day_keys() {
        let mut daily = vec![
            vec![
                Day::default(),
                Day {
                    start: 42,
                    requests: 1,
                    ..Default::default()
                },
            ],
            vec![Day {
                start: 99,
                requests: 2,
                missing: 1,
                ..Default::default()
            }],
        ];
        compact_budget_days(&mut daily);
        assert_eq!(daily[0].len(), 1);
        assert_eq!(daily[0][0].start, 42);
        assert_eq!(daily[1][0].missing, 1);
    }

    #[test]
    fn split_at_local_midnight_preserves_cost_and_missing_prices() {
        let boundary = day_bucket_start(1_750_000_000_000).unwrap();
        let mut bins = days(boundary - 100, boundary + 100).unwrap();
        assert_eq!(bins.len(), 2);
        assert_eq!(bins[0].end, bins[1].start);
        assert_eq!(days(boundary - 100, boundary).unwrap().len(), 1);
        let mut rows: Vec<_> = [boundary - 1, boundary, boundary + 1]
            .into_iter()
            .map(|ts| make_session_row("codex", ts, 100, 50, 0, 10))
            .collect();
        rows[2].model_id = "missing".into();
        let prices = BTreeMap::from([(
            "claude-sonnet".into(),
            ModelPrice {
                output: 10.0,
                ..Default::default()
            },
        )]);
        let session = aggregate_with_days(
            "codex",
            "s",
            &rows,
            &mut SessionPrices::new(&prices),
            7.0,
            boundary + 100,
            &Default::default(),
            true,
            false,
            &mut bins,
        );
        assert_eq!((bins[0].requests, bins[1].requests), (1, 2));
        assert_eq!((bins[0].missing, bins[1].missing), (0, 1));
        assert!(bins[0].usd > 0.0);
        assert_eq!(bins[0].usd + bins[1].usd, session.cost_usd);
        assert_eq!(bins[0].cny + bins[1].cny, session.cost_cny);
    }
}
