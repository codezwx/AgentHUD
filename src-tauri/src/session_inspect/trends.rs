//! On-demand comparison of adjacent, half-open windows in the indexed task ledger.
use super::*;
use crate::local_day::{day_bucket_start, next_day_bucket_start};

#[derive(Clone, Default, Serialize)]
pub(super) struct Day {
    start: i64,
    pub(super) end: i64,
    usd: f64,
    cny: f64,
    requests: i64,
    missing: i64,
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

fn period(
    from: i64,
    to: i64,
    prices: &mut SessionPrices<'_>,
    fx: f64,
    include_days: bool,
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
            period(end - 2 * span, end - span, &mut prices, fx, true)?,
            period(end - span, end, &mut prices, fx, true)?,
        ])
    })
    .await
    .map_err(|e| e.to_string())?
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
            let mut result = period(budget_start(end, month)?, end, &mut prices, fx, month)?;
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

#[cfg(test)]
mod tests {
    use super::super::tests::make_session_row;
    use super::*;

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
