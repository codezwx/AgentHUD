use super::*;
use crate::sync::{RemoteUsageRecord, RemoteUsageRecords, RemoteUsageRecordsRequest};

pub(super) struct RemoteStage {
    pub(super) conn: Connection,
    sources: std::collections::BTreeSet<String>,
    speed_from_ms: Option<i64>,
    local_attached: std::cell::Cell<bool>,
}

/// 同步服务的明细分页写入临时 SQLite 库，供本机/远端复用同一套聚合 SQL。
/// 「全部」可能有很长的历史，临时库随连接释放，单次网络响应最多 5000 行。
pub(super) fn load_remote_usage(
    from_ms: i64,
    to_ms: i64,
    device: Option<&str>,
    speed_from_ms: Option<i64>,
) -> Result<RemoteStage, String> {
    let cfg = crate::sync::load_sync_config()?;
    let request = remote_usage_request(&cfg, from_ms, to_ms, device)?;
    load_remote_usage_with(request, speed_from_ms, |req| {
        crate::sync::fetch_remote_usage_records_with_config(req, &cfg)
    })
}

fn remote_usage_request(
    cfg: &crate::sync::SyncConfig,
    from_ms: i64,
    to_ms: i64,
    device: Option<&str>,
) -> Result<RemoteUsageRecordsRequest, String> {
    remote_records_request_for_scope(
        cfg,
        &SOURCES,
        from_ms,
        to_ms,
        None,
        MAX_FETCH_ROWS,
        device,
    )
}

fn load_remote_usage_with(
    mut req: RemoteUsageRecordsRequest,
    speed_from_ms: Option<i64>,
    mut fetch: impl FnMut(RemoteUsageRecordsRequest) -> Result<RemoteUsageRecords, String>,
) -> Result<RemoteStage, String> {
    let mut conn = Connection::open("").map_err(|e| e.to_string())?;
    conn.execute_batch(
        "CREATE TABLE remote_usage (
            device_id TEXT, source TEXT, local_rowid INTEGER, started_at INTEGER,
            model_id TEXT, provider_id TEXT, input_tokens INTEGER, output_tokens INTEGER,
            cache_read_input_tokens INTEGER, cache_creation_input_tokens INTEGER,
            computed_total_tokens INTEGER, duration_ms REAL, time_to_first_token_ms REAL,
            status TEXT, service_tier TEXT, session_id TEXT, usage_project TEXT,
            evidence TEXT, reasoning_tokens INTEGER, project_key TEXT, project_display TEXT,
            raw_status TEXT, error_code TEXT, retry_count INTEGER, timing_estimated INTEGER,
            PRIMARY KEY (device_id, source, local_rowid)
        );",
    )
    .map_err(|e| e.to_string())?;

    let mut sources = std::collections::BTreeSet::new();
    let devices: Vec<_> = req.devices.split(',').map(str::trim).filter(|s| !s.is_empty()).collect();
    let excluded: Vec<_> = req.exclude_device.split(',').map(str::trim).filter(|s| !s.is_empty()).collect();
    while req.from_ms < req.to_ms {
        let page = fetch(req.clone())?;
        let Some(oldest) = page.rows.last().map(|row| row.started_at) else {
            break;
        };
        if page.rows.iter().any(|row| row.started_at < req.from_ms || row.started_at >= req.to_ms) {
            return Err("同步服务返回了范围外的用量明细".into());
        }
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        {
            let mut insert = tx
                .prepare_cached(
                    "INSERT OR REPLACE INTO remote_usage VALUES (
                    ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14,
                    ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25
                )",
                )
                .map_err(|e| e.to_string())?;
            for row in &page.rows {
                if !is_remote_source(&row.source)
                    || if devices.is_empty() {
                        excluded.contains(&row.device_id.as_str())
                    } else {
                        !devices.contains(&row.device_id.as_str())
                    }
                {
                    continue;
                }
                if !sources.contains(&row.source) {
                    sources.insert(row.source.clone());
                }
                let project = row
                    .project_key
                    .as_deref()
                    .filter(|key| !key.trim().is_empty())
                    .or(row.project_display.as_deref());
                // 常用字段直接复用聚合列。只为本期保留还原记录所需的附加字段。
                let detail = speed_from_ms.is_some_and(|from| row.started_at >= from);
                let evidence = row.speed_evidence.as_ref()
                    .filter(|_| detail)
                    .map(serde_json::to_string)
                    .transpose()
                    .map_err(|e| e.to_string())?;
                insert
                    .execute(params![
                        row.device_id,
                        row.source,
                        row.local_rowid,
                        row.started_at,
                        row.model_id,
                        row.provider_id,
                        row.input_tokens,
                        row.output_tokens,
                        row.cache_read_input_tokens,
                        row.cache_creation_input_tokens,
                        row.computed_total_tokens,
                        row.duration_ms,
                        row.time_to_first_token_ms,
                        normalize_status(row.status.as_deref()),
                        row.service_tier,
                        row.session_id,
                        project,
                        evidence,
                        detail.then_some(row.reasoning_tokens),
                        row.project_key.as_deref().filter(|_| detail),
                        row.project_display.as_deref().filter(|_| detail),
                        row.status.as_deref().filter(|_| detail),
                        row.error_code.as_deref().filter(|_| detail),
                        detail.then_some(row.retry_count),
                        row.timing_estimated.filter(|_| detail),
                    ])
                    .map_err(|e| e.to_string())?;
            }
        }
        tx.commit().map_err(|e| e.to_string())?;
        if req.offset.saturating_add(page.rows.len() as i64) >= page.total {
            break;
        }
        // 只在同毫秒内使用 offset。较新的请求在翻页期间入库时不会推移整页。
        let tied = page
            .rows
            .iter()
            .rev()
            .take_while(|row| row.started_at == oldest)
            .count() as i64;
        let next_to = oldest.saturating_add(1);
        req.offset = if next_to == req.to_ms {
            req.offset.saturating_add(tied)
        } else {
            tied
        };
        req.to_ms = next_to;
    }
    conn.execute_batch("CREATE INDEX remote_usage_source_time ON remote_usage(source, started_at)")
        .map_err(|e| e.to_string())?;
    Ok(RemoteStage { conn, sources, speed_from_ms, local_attached: std::cell::Cell::new(false) })
}

pub(super) fn select_source(
    stage: &RemoteStage,
    source: &'static str,
    local: Option<&Connection>,
) -> rusqlite::Result<bool> {
    if !stage.sources.contains(source) {
        return Ok(false);
    }
    let staging = &stage.conn;
    staging.execute_batch("DROP VIEW IF EXISTS temp.model_usage")?;
    if stage.local_attached.get() {
        staging.execute_batch("DETACH DATABASE local_usage")?;
        stage.local_attached.set(false);
    }
    let local_select = if let Some(local) = local {
        let path = local
            .path()
            .ok_or(rusqlite::Error::InvalidPath(PathBuf::new()))?;
        let escaped = path
            .replace('%', "%25")
            .replace('?', "%3f")
            .replace('#', "%23");
        staging.execute(
            "ATTACH DATABASE ?1 AS local_usage",
            [format!("file:{escaped}?mode=ro")],
        )?;
        stage.local_attached.set(true);
        let columns = local.prepare("SELECT * FROM model_usage LIMIT 0")?;
        let has = |name: &str| columns.column_index(name).is_ok();
        let column = |name| {
            if has(name) {
                name
            } else {
                "NULL"
            }
        };
        let tokens = token_sql_for_columns(source, has);
        let input = &tokens.input;
        let output = &tokens.output;
        let read = &tokens.cache_read;
        let write = &tokens.cache_write;
        let total = &tokens.raw_total;
        let project = project_expr(local, source).unwrap_or_else(|| "NULL".into());
        format!(
            "SELECT started_at, model_id, {}, {input}, {output}, {read}, {write}, {total},
                    {}, {}, {}, {}, {}, {project}
             FROM local_usage.model_usage UNION ALL ",
            column("provider_id"),
            column("duration_ms"),
            column("time_to_first_token_ms"),
            column("status"),
            column("service_tier"),
            column("session_id"),
        )
    } else {
        String::new()
    };
    // source 只能来自调用方的 SOURCES 静态列表。
    staging.execute_batch(&format!(
        "CREATE TEMP VIEW model_usage (
            started_at, model_id, provider_id, input_tokens, output_tokens, cache_read_input_tokens,
            cache_creation_input_tokens, computed_total_tokens, duration_ms, time_to_first_token_ms,
            status, service_tier, session_id, usage_project
        ) AS {local_select}
        SELECT started_at, model_id, provider_id, input_tokens, output_tokens, cache_read_input_tokens,
               cache_creation_input_tokens, computed_total_tokens, duration_ms, time_to_first_token_ms,
               status, service_tier, session_id, usage_project
        FROM remote_usage WHERE source = '{source}'"
    ))?;
    Ok(true)
}

pub(super) fn speed_rows(
    stage: &RemoteStage,
    source: &str,
) -> Result<Vec<RemoteUsageRecord>, String> {
    let Some(from) = stage.speed_from_ms else { return Ok(Vec::new()) };
    let mut stmt = stage.conn.prepare(
        "SELECT device_id, local_rowid, started_at, model_id, provider_id, input_tokens,
                output_tokens, cache_read_input_tokens, cache_creation_input_tokens,
                computed_total_tokens, duration_ms, time_to_first_token_ms, service_tier,
                session_id, evidence, reasoning_tokens, project_key, project_display,
                raw_status, error_code, retry_count, timing_estimated
         FROM remote_usage WHERE source = ?1 AND started_at >= ?2"
    ).map_err(|e| e.to_string())?;
    let rows = stmt.query_map(params![source, from], |row| {
        let evidence: Option<String> = row.get(14)?;
        let speed_evidence = evidence.as_deref().map(serde_json::from_str).transpose()
            .map_err(|e| rusqlite::Error::FromSqlConversionFailure(
                14, rusqlite::types::Type::Text, Box::new(e)
            ))?;
        Ok(RemoteUsageRecord {
            device_id: row.get(0)?,
            source: source.to_string(),
            local_rowid: row.get(1)?,
            started_at: row.get(2)?,
            model_id: row.get(3)?,
            provider_id: row.get(4)?,
            input_tokens: row.get(5)?,
            output_tokens: row.get(6)?,
            cache_read_input_tokens: row.get(7)?,
            cache_creation_input_tokens: row.get(8)?,
            computed_total_tokens: row.get(9)?,
            duration_ms: row.get(10)?,
            time_to_first_token_ms: row.get(11)?,
            service_tier: row.get(12)?,
            session_id: row.get(13)?,
            speed_evidence,
            reasoning_tokens: row.get(15)?,
            project_key: row.get(16)?,
            project_display: row.get(17)?,
            status: row.get(18)?,
            error_code: row.get(19)?,
            retry_count: row.get(20)?,
            timing_estimated: row.get(21)?,
        })
    }).map_err(|e| e.to_string())?;
    rows.collect::<rusqlite::Result<Vec<_>>>().map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn merges_all_devices_without_local_duplicates_and_filters_a_single_device() {
        let now = 1_800_000_000_000;
        let from = now - 86_400_000;
        let previous = from - 86_400_000;
        let row = |device: &str, source: &str, id: i64, at: i64, tokens: i64| {
            serde_json::from_value::<RemoteUsageRecord>(serde_json::json!({
                "device_id": device, "source": source, "local_rowid": id, "started_at": at,
                "model_id": "sample-model", "computed_total_tokens": tokens,
                "session_id": format!("session-{device}"), "project_key": "/remote/project",
                "duration_ms": 400, "service_tier": "fast"
            }))
            .unwrap()
        };
        let records = [
            row("local", "codex", 1, now - 1, 999),
            row("remote", "codex", 1, now - 1, 40),
            row("remote", "codex", 2, now - 1, 60),
            row("second", "codex", 1, now - 1, 20),
            row("second", "cursor", 1, now - 1, 777),
            row("remote", "codex", 3, from - 1, 30),
        ];
        let load = |device| {
            let mut pages = 0;
            let request = remote_records_request(&SOURCES, previous, now, None, 2, device, "local");
            let staging = load_remote_usage_with(request, Some(from), |query| {
                pages += 1;
                let matching: Vec<_> = records
                    .iter()
                    .filter(|row| {
                        row.started_at >= query.from_ms
                            && row.started_at < query.to_ms
                            && row.device_id != query.exclude_device
                            && (query.devices.is_empty() || row.device_id == query.devices)
                    })
                    .collect();
                Ok(RemoteUsageRecords {
                    total: matching.len() as i64,
                    rows: matching
                        .into_iter()
                        .skip(query.offset as usize)
                        .take(query.limit as usize)
                        .cloned()
                        .collect(),
                    ..Default::default()
                })
            })
            .unwrap();
            assert!(
                pages > 1,
                "the records sharing a millisecond must cross a page boundary"
            );
            staging
        };
        let local_path =
            std::env::temp_dir().join(format!("agenthud usage {}.sqlite", uuid::Uuid::new_v4()));
        let local = Connection::open(&local_path).unwrap();
        local.execute_batch(&format!(
            "CREATE TABLE model_usage (
                started_at INTEGER, model_id TEXT, computed_total_tokens INTEGER,
                duration_ms INTEGER, session_id TEXT, service_tier TEXT
             );
             CREATE TABLE session_meta (session_id TEXT, project_key TEXT);
             INSERT INTO session_meta VALUES ('local-session', '/local/project');
             INSERT INTO model_usage VALUES ({}, 'sample-model', 10, 100, 'local-session', 'standard');",
             now - 1,
        )).unwrap();

        let all = load(None);
        assert!(select_source(&all, "codex", Some(&local)).unwrap());
        assert!(!select_source(&all, "claude", None).unwrap());
        let pricing = BTreeMap::new();
        let (models, _, _) =
            query_source_model_usage(&all.conn, "codex", from, now, &pricing, 1.0).unwrap();
        assert_eq!(models.len(), 1);
        assert_eq!(models[0].total_tokens, 130);
        assert_eq!(models[0].requests, 4);
        assert_eq!(models[0].avg_duration_ms, Some(325.0));
        assert_eq!(
            query_source_model_usage(&all.conn, "codex", previous, from, &pricing, 1.0)
                .unwrap()
                .0[0]
                .total_tokens,
            30
        );
        let fast = query_codex_modes(&all.conn, from, now).unwrap();
        assert_eq!(fast.modes["fast"].total_tokens, 120);
        assert_eq!(fast.modes["standard"].total_tokens, 10);
        assert_eq!(speed_rows(&all, "codex").unwrap().len(), 3);
        let trends = query_source_model_usage_trend(
            &all.conn,
            "codex",
            from,
            now,
            trend_bucket_expr("hour").unwrap(),
            &pricing,
        )
        .unwrap();
        assert_eq!(
            trends.values().map(|item| item.total_tokens).sum::<i64>(),
            130
        );
        assert_eq!(
            query_source_activity(&all.conn, "codex", from, now, true)
                .unwrap()
                .heat
                .iter()
                .map(|item| item.2)
                .sum::<i64>(),
            130
        );
        let mut projects = BTreeMap::new();
        let mut sessions = BTreeMap::new();
        query_source_groups(&all.conn, "codex", from, now, &pricing, 1.0, &mut projects, &mut sessions).unwrap();
        assert_eq!(projects["/remote/project"].total_tokens, 120);
        assert_eq!(projects["/local/project"].total_tokens, 10);
        assert_eq!(sessions["session-remote"].total_tokens, 100);
        assert_eq!(sessions["local-session"].total_tokens, 10);

        let selected = load(Some("remote"));
        assert!(select_source(&selected, "codex", None).unwrap());
        assert_eq!(
            query_source_model_usage(&selected.conn, "codex", from, now, &pricing, 1.0)
                .unwrap()
                .0[0]
                .total_tokens,
            100
        );
        assert_eq!(
            query_source_model_usage(&local, "codex", from, now, &pricing, 1.0)
                .unwrap()
                .0[0]
                .total_tokens,
            10
        );
        drop(all);
        drop(local);
        std::fs::remove_file(local_path).unwrap();
    }

    #[test]
    fn stage_round_trips_current_records_and_filters_mixed_pages() {
        let record: RemoteUsageRecord = serde_json::from_value(serde_json::json!({
            "device_id":"other", "source":"codex", "local_rowid":7, "started_at":100,
            "model_id":"model", "provider_id":"provider", "input_tokens":18, "output_tokens":9,
            "cache_read_input_tokens":4, "cache_creation_input_tokens":3,
            "computed_total_tokens":27, "reasoning_tokens":6, "service_tier":"fast",
            "project_key":"   ", "project_display":"/path", "duration_ms":355.5,
            "time_to_first_token_ms":22.25, "session_id":"session", "status":"unknown",
            "retry_count":2, "error_code":"timeout", "timing_estimated":false,
            "speed_evidence":{"version":1,"span_ms":null,"quality":null}
        })).unwrap();
        let load = |device, start| {
            let req = remote_records_request(&SOURCES, 1, 200, None, 100, device, "local");
            load_remote_usage_with(req, start, |_| {
                let mut duplicate = record.clone();
                duplicate.output_tokens = 1;
                let mut local = record.clone();
                local.device_id = "local".into();
                let mut previous = record.clone();
                previous.started_at = 99;
                previous.local_rowid = 8;
                Ok(RemoteUsageRecords {
                    total: 4, rows: vec![duplicate, record.clone(), local, previous],
                    ..Default::default()
                })
            }).unwrap()
        };
        let all = load(None, Some(100));
        let restored = speed_rows(&all, "codex").unwrap();
        assert_eq!(restored.len(), 1);
        assert_eq!(serde_json::to_value(&restored[0]).unwrap(), serde_json::to_value(&record).unwrap());
        assert!(select_source(&all, "codex", None).unwrap());
        let projected: (i64, String, Option<String>) = all.conn.query_row(
            "SELECT COUNT(*), MIN(usage_project), MAX(status) FROM model_usage", [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))
        ).unwrap();
        assert_eq!(projected, (2, "/path".to_string(), None));
        assert!(speed_rows(&load(None, None), "codex").unwrap().is_empty());
        let missing = load(Some("third"), Some(1));
        assert!(!select_source(&missing, "codex", None).unwrap());
    }

    #[test]
    fn stage_rejects_out_of_range_final_page() {
        let req = remote_records_request(&SOURCES, 1, 200, None, 100, None, "local");
        let result = load_remote_usage_with(req, None, |_| Ok(RemoteUsageRecords {
            total: 1,
            rows: vec![serde_json::from_value(serde_json::json!({
                "device_id":"other", "source":"codex", "started_at":200
            })).unwrap()],
            ..Default::default()
        }));
        assert!(result.is_err());
    }

    #[test]
    fn island_remote_request_gates_all_devices_and_allows_selected_without_local_id() {
        let cfg = |enabled: bool, token: &str, device_id: &str| {
            crate::sync::SyncConfig {
                enabled,
                device_token: token.to_string(),
                device_id: device_id.to_string(),
                server_url: "https://sync.invalid".into(),
                ..Default::default()
            }
        };
        for (label, config) in [
            ("disabled", cfg(false, "token", "dev-1")),
            ("no token", cfg(true, "", "dev-1")),
            ("missing id", cfg(true, "token", "")),
            ("blank id", cfg(true, "token", " \t\n ")),
        ] {
            assert!(
                remote_usage_request(&config, 0, 1000, None).is_err(),
                "{label}: all-device island query must require local exclusion"
            );
        }
        for (label, config) in [
            ("disabled", cfg(false, "token", "dev-1")),
            ("no token", cfg(true, "", "dev-1")),
        ] {
            assert!(
                remote_usage_request(&config, 0, 1000, Some("dev-2")).is_err(),
                "{label}: selected-device island query requires usable sync"
            );
        }

        let valid = cfg(true, "token", "dev-1");
        let all = remote_usage_request(&valid, 0, 1000, None).unwrap();
        assert_eq!(all.devices, "");
        assert_eq!(all.exclude_device, "dev-1");
        assert_eq!(all.limit, MAX_FETCH_ROWS);

        let missing_id = cfg(true, "token", " \t ");
        let selected = remote_usage_request(&missing_id, 0, 1000, Some(" dev-2 "))
            .expect("selected remote device must not depend on local id");
        assert_eq!(selected.devices, "dev-2");
        assert_eq!(selected.exclude_device, "");
        assert_eq!(selected.limit, MAX_FETCH_ROWS);

        assert!(remote_usage_request(&missing_id, 0, 1000, Some(" \t ")).is_err());
    }
}
