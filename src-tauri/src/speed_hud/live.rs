//! Display only. Never writes estimated tokens to the usage database.
//! Agent Speed METRICS §§3.3, 4.1–4.3 and 6.1–6.3 (MIT, zoefix).
use super::{live_source_db_path, LiveSample, LIVE_WINDOW_MS, LOOKBACK_MS, MAX_SPAN_MS};
use serde_json::Value;
use std::{
    collections::{HashMap, HashSet, VecDeque},
    fs,
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
    time::UNIX_EPOCH,
};

const STALE: i64 = 300_000;
const TAIL: u64 = 512 * 1024;

const DISPATCH_MS: i64 = 6_000;

struct Dispatch {
    at: i64,
    model: String,
    call: String,
    child: Option<String>,
}

#[derive(Default)]
struct Stream {
    cues: super::cues::Tracker,
    dispatches: VecDeque<Dispatch>,
    offset: u64,
    model: String,
    provider: String,
    pending: Option<i64>,
    first: Option<i64>,
    generating: bool,
    task: Option<bool>,
    tool: bool,
    action: Option<&'static str>,
    last: i64,
    modern: bool,
    legacy_total: Option<(i64, i64)>,
    last_id: String,
    step_id: String,
    partial: Option<LiveSample>,
    completed: VecDeque<LiveSample>,
}

fn stamp(v: &Value) -> Option<i64> {
    chrono::DateTime::parse_from_rfc3339(v.get("timestamp")?.as_str()?)
        .ok()
        .map(|t| t.timestamp_millis())
}

fn tool_kind(name: &str) -> &'static str {
    match name {
        "Read" | "read_file" => "read",
        "Write" | "Edit" | "MultiEdit" | "apply_patch" | "patch_apply_begin" => "edit",
        "Grep" | "Glob" | "WebSearch" | "web_search_call" | "search" => "search",
        "Bash" | "shell" | "exec_command" | "exec_command_begin" | "shell_command" => "shell",
        "Agent" | "Task" | "spawn_agent" => "delegate",
        _ => "tool",
    }
}

impl Stream {
    fn dispatch(&mut self, ts: i64, call: &Value) {
        let id = call.as_str().filter(|id| id.len() <= 256).unwrap_or("");
        if !id.is_empty() && self.dispatches.iter().any(|d| d.call == id) {
            return;
        }
        if self.dispatches.len() == 8 {
            self.dispatches.pop_front();
        }
        self.dispatches.push_back(Dispatch {
            at: ts, model: self.model.clone(), call: id.into(), child: None,
        });
    }

    // Resolve only an explicit child id from a matching Codex spawn response.
    // Neither tool arguments nor responses nor thread ids enter the snapshot.
    fn spawn_result(&mut self, payload: &Value) {
        let Some(call) = payload["call_id"].as_str().filter(|s| !s.is_empty()) else { return };
        let Some(index) = self.dispatches.iter().position(|d| d.call == call) else { return };
        let output = &payload["output"];
        let decoded = output.as_str().filter(|s| s.len() <= 4096)
            .and_then(|s| serde_json::from_str::<Value>(s).ok());
        let result = decoded.as_ref().unwrap_or(output);
        if !result["error"].is_null() || !payload["error"].is_null() {
            self.dispatches.remove(index);
            return;
        }
        if let Some(id) = result["agent_id"].as_str().or_else(|| payload["new_thread_id"].as_str())
            .filter(|id| !id.is_empty() && id.len() <= 128)
        {
            self.dispatches[index].child = Some(format!("codex:{id}"));
        }
    }

    fn begin(&mut self, ts: i64) {
        if let Some(partial) = self.partial.take() {
            self.completed.push_back(partial);
            if self.completed.len() > 64 {
                self.completed.pop_front();
            }
        }
        self.action = None;
        self.step_id.clear();
        self.task = Some(true);
        self.tool = false;
        self.pending = Some(ts);
        self.first = None;
        self.generating = true;
    }
    fn stop(&mut self) {
        self.partial = None;
        self.pending = None;
        self.first = None;
        self.generating = false;
    }
    fn finish(&mut self, key: &str, ts: i64, output: i64, id: &str) {
        if !id.is_empty() && id == self.last_id {
            return;
        }
        self.last_id = id.to_owned();
        if let Some(start) = self.pending {
            if (0..=MAX_SPAN_MS as i64).contains(&(ts - start))
                && output > 0
                && !self.model.is_empty()
            {
                self.completed.push_back(LiveSample {
                    source: key.split_once(':').unwrap().0.into(),
                    session_key: key.into(),
                    request_id: if self.step_id.is_empty() {
                        id.into()
                    } else {
                        self.step_id.clone()
                    },
                    origin_ms: Some(start),
                    model_id: self.model.clone(),
                    provider: self.provider.clone(),
                    tokens: output as f64,
                    start_ms: start.min(ts - 500),
                    end_ms: ts,
                    provisional: false,
                    unfinalized: false,
                    generation: false,
                    ttft_ms: self
                        .first
                        .filter(|t| *t >= start && *t <= ts)
                        .map(|t| (t - start) as f64),
                });
                if self.completed.len() > 64 {
                    self.completed.pop_front();
                }
            }
        }
        self.stop();
    }
    fn event(&mut self, source: &str, key: &str, v: &Value) {
        if source == "copilot" {
            let Some(ts) = stamp(v) else { return };
            let kind = v["type"].as_str().unwrap_or("");
            match kind {
                "user.message" | "assistant.turn_start" => self.begin(ts),
                "assistant.message_delta" | "assistant.reasoning_delta" => {
                    self.task = Some(true);
                    self.tool = false;
                    self.generating = true;
                    self.first.get_or_insert(ts);
                }
                "tool.execution_start" | "tool.execution_complete" => {
                    self.action = (kind == "tool.execution_start").then(|| {
                        tool_kind(v["data"]["toolName"].as_str().unwrap_or(""))
                    });
                    if self.action == Some("delegate") {
                        self.dispatch(ts, &v["data"]["toolCallId"]);
                    }
                    self.task = Some(true);
                    self.tool = true;
                    self.stop();
                }
                "assistant.message" => self.stop(),
                "session.idle" | "session.shutdown" | "session.error" | "abort"
                | "assistant.turn_end" => {
                    self.task = Some(false);
                    self.stop();
                }
                _ => return,
            }
            self.last = ts;
            return;
        }
        if source == "dsh" {
            if let Some(rows) = v.get("records").and_then(Value::as_array) {
                for row in rows {
                    self.event(source, key, row);
                }
                return;
            }
            let v = v.get("event").unwrap_or(v);
            let Some(ts) = v["time"].as_i64() else { return };
            self.last = ts;
            let kind = v["type"].as_str().unwrap_or("");
            match kind {
                "turn/start" | "request/header" | "step/start" | "assistant/message" => {
                    self.task = Some(true)
                }
                "turn/end" | "turn/abort" | "step/error" | "turn/error" => self.task = Some(false),
                _ if kind.starts_with("tool/") => {
                    self.action = (kind == "tool/start").then(|| {
                        tool_kind(v["data"]["name"].as_str().unwrap_or(""))
                    });
                    if self.action == Some("delegate") {
                        self.dispatch(ts, &v["data"]["id"]);
                    }
                    self.task = Some(true);
                    self.tool = true;
                }
                _ => {}
            }
            match kind {
                "request/header" => {
                    if let Some(m) = v
                        .pointer("/data/header/config/model")
                        .and_then(Value::as_str)
                    {
                        self.model = m.into();
                    }
                }
                "step/start" => {
                    self.begin(ts);
                    if let (Some(turn), Some(step)) =
                        (v["data"]["turn"].as_i64(), v["data"]["step"].as_i64())
                    {
                        self.step_id = format!("{}:{turn}:{step}", key.trim_start_matches("dsh:"));
                    }
                }
                "assistant/message" => {
                    let d = &v["data"];
                    if let Some(m) = d.pointer("/message/source/model").and_then(Value::as_str) {
                        self.model = m.into();
                    }
                    if let Some(p) = d
                        .pointer("/message/source/provider")
                        .and_then(Value::as_str)
                    {
                        self.provider = p.into();
                    }
                    self.first = crate::dsh::stream_bounds(d.get("stream")).0;
                    let usage = d.get("usage").filter(|v| v.is_object()).or_else(|| {
                        d["stream"]
                            .as_array()?
                            .iter()
                            .rev()
                            .find_map(|c| c.pointer("/chunk/usage"))
                    });
                    let tokens = usage.and_then(|u| u["outputTokens"].as_i64()).unwrap_or(0);
                    self.finish(key, ts, tokens, d["message"]["id"].as_str().unwrap_or(""));
                }
                "turn/end" | "turn/abort" | "step/error" | "turn/error" => self.stop(),
                _ => {}
            }
            return;
        }
        let Some(ts) = stamp(v) else { return };
        let kind = v["type"].as_str().unwrap_or("");
        self.last = ts;
        if source == "claude" {
            let msg = &v["message"];
            if kind == "user" {
                for block in msg["content"].as_array().into_iter().flatten() {
                    self.cues.claude(&self.model, ts, block);
                }
            }
            if kind == "assistant" {
                self.action = msg["content"].as_array()
                    .and_then(|a| a.iter().find(|b| b["type"] == "tool_use"))
                    .map(|b| tool_kind(b["name"].as_str().unwrap_or("")));
                self.tool = msg["stop_reason"] == "tool_use"
                    || msg["content"]
                        .as_array()
                        .is_some_and(|a| a.iter().any(|b| b["type"] == "tool_use"));
                self.task = Some(
                    v["isApiErrorMessage"] != true && (self.tool || msg["stop_reason"].is_null()),
                );
            } else if kind == "system"
                && matches!(
                    v["subtype"].as_str(),
                    Some("turn_duration" | "api_error" | "stop_hook_summary")
                )
            {
                self.task = Some(false);
                self.stop();
            }
            match kind {
                "user"
                    if v["toolEndsTurn"] == true
                        || msg["content"]
                            .as_str()
                            .is_some_and(|s| s.starts_with("[Request interrupted")) =>
                {
                    self.task = Some(false);
                    self.stop()
                }
                "api-request" | "user" => self.begin(ts),
                "system" if v["subtype"] == "api_error" => self.stop(),
                "assistant" => {
                    if v["isApiErrorMessage"] == true {
                        self.stop();
                        return;
                    }
                    if let Some(m) = msg["model"].as_str().filter(|m| *m != "<synthetic>") {
                        self.model = m.into()
                    } else {
                        return;
                    }
                    for block in msg["content"].as_array().into_iter().flatten() {
                        self.cues.claude(&self.model, ts, block);
                        if block["type"] == "tool_use"
                            && tool_kind(block["name"].as_str().unwrap_or("")) == "delegate"
                        {
                            self.dispatch(ts, &block["id"]);
                        }
                    }
                    self.first.get_or_insert(ts);
                    if !msg["stop_reason"].is_null() {
                        self.finish(
                            key,
                            ts,
                            msg["usage"]["output_tokens"].as_i64().unwrap_or(0),
                            msg["id"].as_str().unwrap_or(""),
                        );
                    } else {
                        let tool = msg["content"]
                            .as_array()
                            .is_some_and(|blocks| blocks.iter().any(|b| b["type"] == "tool_use"));
                        self.generating = !tool;
                        if let Some(start) = self
                            .pending
                            .filter(|t| (0..=MAX_SPAN_MS as i64).contains(&(ts - *t)))
                        {
                            self.partial = Some(LiveSample {
                                request_id: msg["id"].as_str().unwrap_or("").into(),
                                origin_ms: Some(start),
                                source: source.into(),
                                session_key: key.into(),
                                model_id: self.model.clone(),
                                provider: self.provider.clone(),
                                tokens: 0.,
                                start_ms: start.min(ts - 500),
                                end_ms: ts,
                                provisional: true,
                                unfinalized: true,
                                ttft_ms: self.first.map(|first| (first - start) as f64),
                                generation: false,
                            });
                        }
                    }
                }
                _ => {}
            }
            return;
        }
        let p = &v["payload"];
        let ty = p["type"].as_str().unwrap_or("");
        if matches!(kind, "event_msg" | "response_item") {
            self.cues.codex(&self.model, ts, p);
        }
        if kind == "response_item" && ty.ends_with("_call")
            && tool_kind(p["name"].as_str().unwrap_or("")) == "delegate"
        {
            self.dispatch(ts, &p["call_id"]);
        } else if (kind == "response_item" && ty == "function_call_output")
            || (kind == "event_msg" && ty == "collab_agent_spawn_end")
        {
            self.spawn_result(p);
        }
        if kind == "event_msg" && ty.ends_with("_end") {
            self.action = None;
        }
        let role = p["role"].as_str().unwrap_or("");
        if kind == "event_msg"
            && matches!(
                ty,
                "task_complete" | "turn_aborted" | "task_aborted" | "error"
            )
        {
            self.task = Some(false);
        } else if kind == "event_msg"
            && matches!(
                ty,
                "exec_command_begin" | "mcp_tool_call_begin" | "patch_apply_begin"
            )
        {
            self.task = Some(true);
            self.tool = true;
            self.action = Some(tool_kind(ty));
        } else if kind == "event_msg"
            && matches!(ty, "agent_message_delta" | "agent_reasoning_delta")
        {
            self.task = Some(true);
            self.tool = false;
            self.first.get_or_insert(ts);
            self.generating = true;
        } else if kind == "response_item"
            && (ty.ends_with("_call")
                || ty.ends_with("_output")
                || ty == "reasoning"
                || (ty == "message" && role == "assistant"))
        {
            self.task = Some(true);
            self.action = ty.ends_with("_call").then(|| tool_kind(p["name"].as_str().unwrap_or(ty)));
            self.tool = ty.ends_with("_call") || ty.ends_with("_output");
        }
        match kind {
            "turn_context" => {
                if let Some(m) = p["model"].as_str() {
                    self.model = m.into()
                }
            }
            "event_msg"
                if matches!(
                    ty,
                    "task_complete" | "turn_aborted" | "task_aborted" | "error"
                ) =>
            {
                self.stop()
            }
            "event_msg"
                if matches!(ty, "task_started" | "user_message") && self.first.is_none() =>
            {
                self.begin(ts)
            }
            "response_item"
                if ty.ends_with("_output")
                    || (self.first.is_none()
                        && (ty == "message"
                            && matches!(role, "user" | "developer" | "system"))) =>
            {
                self.begin(ts)
            }
            "response_item"
                if ty == "reasoning"
                    || ty.ends_with("_call")
                    || (ty == "message" && role == "assistant") =>
            {
                self.first.get_or_insert(ts);
                self.generating = true;
            }
            "token_usage_record" => {
                if p["thread_id"].as_str().is_some_and(|id| !key.ends_with(id)) {
                    self.stop();
                    return;
                }
                self.modern = true;
                if let Some(m) = p["model"].as_str() {
                    self.model = m.into();
                }
                self.finish(
                    key,
                    ts,
                    p["usage"]["output_tokens"].as_i64().unwrap_or(0),
                    p["response_id"].as_str().unwrap_or(""),
                );
                self.pending = Some(ts);
            }
            "event_msg" if ty == "token_count" => {
                if self.modern {
                    if self.first.is_some() {
                        self.stop();
                        self.pending = Some(ts);
                    }
                    return;
                }
                let info = &p["info"];
                let totals = &info["total_token_usage"];
                let Some(count) = totals["total_tokens"].as_i64() else {
                    return;
                };
                let out = totals["output_tokens"].as_i64().unwrap_or(0);
                let last = info["last_token_usage"]["output_tokens"]
                    .as_i64()
                    .unwrap_or(out);
                let tokens = match self.legacy_total.replace((count, out)) {
                    Some((n, _)) if n == count => return,
                    Some((n, o)) if count > n && out >= o => out - o,
                    _ => last,
                };
                self.finish(key, ts, tokens, "");
                self.pending = Some(ts);
            }
            _ => {}
        }
    }

    fn refresh(&mut self, path: &Path, source: &str, key: &str, len: u64) -> std::io::Result<()> {
        if len == 0 {
            *self = Self::default();
            return Ok(());
        }
        if self.offset == len {
            return Ok(());
        }
        let mut file = fs::File::open(path)?;
        if self.offset > len || len - self.offset > TAIL {
            let files = self.cues.files;
            *self = Self::default();
            self.cues.files = files;
            self.offset = len.saturating_sub(TAIL);
            if self.offset > 0 && source != "dsh" {
                self.offset -= 1;
            }
        }
        let start = self.offset;
        file.seek(SeekFrom::Start(start))?;
        let mut buf = Vec::new();
        file.take(len - start).read_to_end(&mut buf)?;
        if source == "dsh" {
            let (lines, used) = crate::dsh::decode_frames(&buf);
            for line in lines {
                if let Ok(v) = serde_json::from_str(&line) {
                    self.event(source, key, &v);
                }
            }
            self.offset += used as u64;
        } else {
            for line in buf.split_inclusive(|c| *c == b'\n') {
                if !line.ends_with(b"\n") {
                    break;
                }
                if let Ok(v) = serde_json::from_slice(line) {
                    self.event(source, key, &v);
                }
                self.offset += line.len() as u64;
            }
        }
        Ok(())
    }
}

fn reference(
    history: &[LiveSample],
    key: &str,
    source: &str,
    model: &str,
    now: i64,
) -> Option<f64> {
    // History is sorted newest first. Never use an in-flight estimate as a reference.
    for tier in 0..3 {
        let mut tokens = 0.;
        let mut ms = 0;
        for s in history
            .iter()
            .filter(|s| {
                !s.provisional
                    && s.end_ms >= now - LOOKBACK_MS
                    && match tier {
                        0 => s.session_key == key && now - s.end_ms <= 600_000,
                        1 => !model.is_empty() && s.model_id.eq_ignore_ascii_case(model),
                        _ => s.source == source,
                    }
            })
            .take(if tier == 0 { 3 } else { 10 })
        {
            tokens += s.tokens;
            ms += s.end_ms - s.start_ms;
        }
        if ms > 0 {
            return Some(tokens * 1000. / ms as f64);
        }
    }
    None
}

// METRICS 6.3: a Claude stream can report only a tiny placeholder usage.
// Preserve the measured interval, but never use placeholder tokens as a rate.
fn estimate_unfinalized(samples: &mut [LiveSample], now: i64) {
    for i in 0..samples.len() {
        let s = &samples[i];
        if !s.unfinalized || s.end_ms <= now - LIVE_WINDOW_MS {
            continue;
        }
        let rate = reference(samples, &s.session_key, &s.source, &s.model_id, now);
        samples[i].tokens = rate.unwrap_or_default() * (s.end_ms - s.start_ms) as f64 / 1000.;
    }
}

#[derive(Default)]
struct Monitor {
    checked: i64,
    paths: HashMap<PathBuf, (&'static str, String)>,
    streams: HashMap<PathBuf, Stream>,
    logs: HashMap<PathBuf, ObservedLog>,
}

struct ObservedLog {
    len: u64,
    checked_at: i64,
    changed_at: Option<i64>,
}

fn live_log_len(
    logs: &mut HashMap<PathBuf, ObservedLog>,
    path: &Path,
    source: &str,
    now: i64,
) -> Option<u64> {
    let meta = if source == "copilot" {
        // Copilot's importer ignores symlinked logs. Use the same rule here.
        path.symlink_metadata()
    } else {
        path.metadata()
    }
    .ok()?;
    if !meta.is_file() {
        return None;
    }
    let len = meta.len();
    let observed = logs.entry(path.to_owned()).or_insert(ObservedLog {
        len,
        checked_at: now,
        changed_at: None,
    });
    observed.checked_at = now;
    // Windows can defer updating the write time while an agent keeps its log open.
    if observed.len != len {
        observed.len = len;
        observed.changed_at = Some(now);
    }
    if observed
        .changed_at
        .is_some_and(|at| (0..=STALE).contains(&(now - at)))
    {
        return Some(len);
    }
    let modified = meta.modified().ok()?.duration_since(UNIX_EPOCH).ok()?;
    (modified.as_millis() as i64 >= now - STALE).then_some(len)
}

impl Monitor {
    fn discover(&mut self, now: i64) {
        if (0..2000).contains(&(now - self.checked)) {
            return;
        }
        self.checked = now;
        self.paths.retain(|path, (source, _)| {
            live_log_len(&mut self.logs, path, source, now).is_some()
        });
        if let Some(dirs) = crate::copilot::session_root().and_then(|p| fs::read_dir(p).ok()) {
            for dir in dirs
                .flatten()
                .take(512)
                .filter(|d| d.file_type().is_ok_and(|t| t.is_dir()))
            {
                let path = dir.path().join("events.jsonl");
                if live_log_len(&mut self.logs, &path, "copilot", now).is_some() {
                    self.paths.insert(
                        path,
                        (
                            "copilot",
                            format!("copilot:{}", dir.file_name().to_string_lossy()),
                        ),
                    );
                }
            }
        }
        let mut codex_ids = HashSet::new();
        let codex = crate::codex::session_roots().into_iter().map(|p| ("codex", p));
        let claude = crate::claude::project_roots().into_iter().map(|p| ("claude", p));
        let mut claude_ids = HashSet::new();
        for (source, root) in codex.chain(claude).chain([("dsh", crate::dsh::sessions_root_path())]) {
            if !root.is_dir() {
                continue;
            }
            let mut candidates = HashSet::new();
            // An older project can resume at any time. Use the importer's bounded
            // file index rather than recursively walking old session directories.
            if let Some(db) = live_source_db_path(source).and_then(|p| {
                rusqlite::Connection::open_with_flags(p, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
                    .ok()
            }) {
                let _ = db.busy_timeout(std::time::Duration::from_millis(30));
                if let Ok(mut stmt) =
                    db.prepare("SELECT path FROM file_progress ORDER BY rowid DESC LIMIT 512")
                {
                    if let Ok(rows) = stmt.query_map([], |r| r.get::<_, String>(0)) {
                        candidates.extend(
                            rows.flatten()
                                .map(PathBuf::from)
                                .filter(|p| p.starts_with(&root)),
                        );
                    }
                }
            }
            if source == "codex" {
                for offset in [0, 86_400_000] {
                    if let Some(date) = chrono::DateTime::from_timestamp_millis(now - offset) {
                        let utc = date.format("%Y/%m/%d").to_string();
                        let local = date.with_timezone(&chrono::Local).format("%Y/%m/%d").to_string();
                        for day in std::iter::once(&utc).chain((utc != local).then_some(&local)) {
                            if let Ok(rd) = fs::read_dir(root.join(day)) {
                                candidates.extend(rd.flatten().map(|e| e.path()));
                            }
                        }
                    }
                }
            } else if let Ok(projects) = fs::read_dir(&root) {
                // Newly created sessions are visible before their first DB row.
                for project in projects.flatten().take(128) {
                    if !project.file_type().is_ok_and(|t| t.is_dir()) {
                        continue;
                    }
                    let Some(modified) = project.metadata().ok().and_then(|m| m.modified().ok())
                    else {
                        continue;
                    };
                    if modified.elapsed().is_ok_and(|d| d.as_secs() > 300) {
                        continue;
                    }
                    if let Ok(rd) = fs::read_dir(project.path()) {
                        for file in rd.flatten().take(256) {
                            candidates.insert(if source == "dsh" {
                                file.path().join("session.v4.jsonl.zstd")
                            } else {
                                file.path()
                            });
                        }
                    }
                }
            }
            for path in candidates {
                if path.extension().and_then(|s| s.to_str())
                    != Some(if source == "dsh" { "zstd" } else { "jsonl" })
                {
                    continue;
                }
                if source == "claude" && !claude_ids.insert(path.file_stem().unwrap_or_default().to_owned()) {
                    continue;
                }
                if source == "codex" && !codex_ids.insert(crate::codex::session_id_from_filename(&path)) {
                    continue;
                }
                if live_log_len(&mut self.logs, &path, source, now).is_none() {
                    continue;
                }
                let id = match source {
                    "codex" => crate::codex::session_id_from_filename(&path),
                    "dsh" => path
                        .parent()
                        .and_then(Path::file_name)
                        .unwrap_or_default()
                        .to_string_lossy()
                        .into_owned(),
                    _ => path
                        .file_stem()
                        .unwrap_or_default()
                        .to_string_lossy()
                        .into_owned(),
                };
                self.paths.insert(path, (source, format!("{source}:{id}")));
            }
        }
        // Keep baselines for this scan's candidates, including currently idle logs.
        self.logs.retain(|_, log| log.checked_at == now);
        self.streams
            .retain(|path, state| self.paths.contains_key(path) || now - state.last <= LOOKBACK_MS);
    }

    fn merge(
        &mut self,
        samples: &mut Vec<LiveSample>,
        now: i64,
        tasks: &mut super::activity::Activity,
    ) {
        self.discover(now);
        let mut active = HashMap::new();
        let mut raw = Vec::new();
        let mut dispatched = Vec::new();
        let cfg = super::load_speed_hud_config();
        let files = cfg.bubble_files && cfg.mode == "character" && cfg.enabled;
        let mut models = HashMap::new();
        for (path, (source, key)) in &self.paths {
            let Some(len) = live_log_len(&mut self.logs, path, source, now) else {
                continue;
            };
            let stream = self.streams.entry(path.clone()).or_default();
            stream.cues.files = files;
            if stream.refresh(path, source, key, len).is_err() {
                continue;
            }
            stream.cues.append(now, &mut tasks.cues);
            if !stream.model.is_empty() {
                models.insert(key.as_str(), stream.model.clone());
            }
            stream.dispatches.retain(|d| now.saturating_sub(d.at) <= DISPATCH_MS);
            for d in &stream.dispatches {
                if d.at <= now {
                    dispatched.push((*source, d.model.clone(), d.child.clone(), d.at));
                }
            }
            raw.extend(
                stream
                    .completed
                    .iter()
                    .filter(|s| s.end_ms >= now - LOOKBACK_MS && s.end_ms <= now)
                    .cloned(),
            );
            if let Some(partial) = stream.partial.as_ref().filter(|s| s.end_ms <= now) {
                raw.push(partial.clone());
            }
            if let Some(busy) = stream
                .task
                .filter(|_| (0..=STALE).contains(&(now - stream.last)))
            {
                // DSH exposes step boundaries before the buffered chunks arrive.
                let output = if *source == "dsh" {
                    stream.pending
                } else {
                    stream.first
                };
                let output = output.filter(|_| {
                    stream.generating
                        && !stream.tool
                        && (*source == "dsh" || now - stream.last <= super::IN_FLIGHT_STALE_MS)
                });
                tasks.tail(key, busy, output, &stream.model);
                if busy {
                    let kind = if stream.tool {
                        stream.action.unwrap_or("active")
                    } else if output.is_some() { "output" } else { "active" };
                    tasks.actions.push(super::activity::Action {
                        source: (*source).into(), model: stream.model.clone(), at: stream.last, kind,
                    });
                }
            }
            if *source == "copilot" {
                continue;
            }
            if stream.generating
                && !stream.tool
                && stream.task != Some(false)
                && (0..=STALE).contains(&(now - stream.last))
            {
                if let Some(start) = stream.pending.or(stream.first) {
                    active.insert(
                        key.clone(),
                        (
                            *source,
                            stream.model.clone(),
                            stream.provider.clone(),
                            stream
                                .partial
                                .as_ref()
                                .map(|p| p.request_id.clone())
                                .unwrap_or_else(|| stream.step_id.clone()),
                            start,
                        ),
                    );
                }
            }
        }
        // All tails have been read so parent/child discovery order does not matter.
        tasks.cues.sort_by_key(|cue| std::cmp::Reverse(cue.at));
        tasks.cues.truncate(32);
        dispatched.sort_by_key(|d| std::cmp::Reverse(d.3));
        for (source, model, child, at) in dispatched.into_iter().take(64) {
            tasks.delegations.push(super::activity::Delegation {
                source: source.into(), model, at,
                target: child.as_deref().and_then(|id| models.get(id)).cloned(),
            });
        }
        for (path, state) in &self.streams {
            if !self.paths.contains_key(path) {
                raw.extend(
                    state
                        .completed
                        .iter()
                        .filter(|s| s.end_ms >= now - LOOKBACK_MS && s.end_ms <= now)
                        .cloned(),
                );
            }
        }
        // A log tail can cover only part of a session. Suppress individual
        // replicas, never a whole session or all rows after a timestamp.
        let mut ids = HashSet::new();
        let mut receipts = HashMap::<String, usize>::new();
        let mut exact = HashSet::new();
        let mut replayed = HashSet::new();
        raw.retain(|r| {
            r.request_id.is_empty()
                || replayed.insert((
                    r.session_key.clone(),
                    r.request_id.clone(),
                    r.start_ms,
                    r.end_ms,
                    r.tokens.to_bits(),
                ))
        });
        for r in &raw {
            if !r.request_id.is_empty() {
                ids.insert((&r.session_key, &r.request_id));
            }
            if r.end_ms > now - LIVE_WINDOW_MS {
                if let Some(key) = r.receipt() {
                    *receipts.entry(key).or_default() += 1;
                }
            }
            exact.insert((
                &r.session_key,
                &r.model_id,
                r.start_ms,
                r.end_ms,
                r.tokens.to_bits(),
            ));
        }
        let mut imports = HashMap::<String, usize>::new();
        for key in samples
            .iter()
            .filter(|s| s.end_ms > now - LIVE_WINDOW_MS)
            .filter_map(LiveSample::receipt)
        {
            *imports.entry(key).or_default() += 1;
        }
        samples.retain(|s| {
            if ids.contains(&(&s.session_key, &s.request_id)) {
                return false;
            }
            if s.request_id.is_empty()
                && exact.contains(&(
                    &s.session_key,
                    &s.model_id,
                    s.start_ms,
                    s.end_ms,
                    s.tokens.to_bits(),
                ))
            {
                return false;
            }
            if s.end_ms > now - LIVE_WINDOW_MS
                && s.receipt().is_some_and(|key| {
                    receipts.get(&key) == Some(&1) && imports.get(&key) == Some(&1)
                })
            {
                return false;
            }
            if s.provisional && s.end_ms == now {
                if let Some((_, _, _, id, start)) = active.get(&s.session_key) {
                    return if !s.request_id.is_empty() && !id.is_empty() {
                        s.request_id != *id
                    } else {
                        s.start_ms != *start
                    };
                }
            }
            true
        });
        samples.extend(raw);
        samples.sort_by_key(|s| std::cmp::Reverse(s.end_ms));
        estimate_unfinalized(samples, now);
        let mut pending = Vec::new();
        for (key, (source, mut model, mut provider, request_id, start)) in active {
            let mut begin = start;
            if let Some(latest) = samples.iter().find(|s| s.session_key == key) {
                begin = begin.max(latest.end_ms);
                if model.is_empty() {
                    model = latest.model_id.clone();
                }
                if provider.is_empty() {
                    provider = latest.provider.clone();
                }
            }
            if begin >= now || now - begin > MAX_SPAN_MS as i64 {
                continue;
            }
            let Some(rate) = reference(samples, &key, source, &model, now) else {
                continue;
            };
            if model.is_empty() {
                model = source.into();
            }
            if provider.is_empty() {
                provider = source.into();
            }
            let start_ms = begin.max(now - LIVE_WINDOW_MS);
            pending.push(LiveSample {
                request_id,
                origin_ms: Some(start),
                source: source.into(),
                session_key: key,
                model_id: model,
                provider,
                start_ms,
                end_ms: now,
                tokens: rate * (now - start_ms) as f64 / 1000.,
                provisional: true,
                unfinalized: false,
                ttft_ms: None,
                generation: false,
            });
        }
        samples.extend(pending);
    }
}

static MONITOR: OnceLock<Mutex<Monitor>> = OnceLock::new();

/// Copy the bounded candidate list, then release the monitor before any file IO.
pub(super) fn task_paths() -> Vec<(&'static str, PathBuf)> {
    let Some(state) = MONITOR.get() else { return Vec::new() };
    let Ok(monitor) = state.lock() else { return Vec::new() };
    let mut paths: Vec<_> = monitor.paths.iter().filter_map(|(path, (source, key))| {
        if !matches!(*source, "codex" | "claude") { return None; }
        let at = monitor.streams.get(path)?.last;
        Some((std::cmp::Reverse(at), *source, key, path))
    }).collect();
    paths.sort_unstable();
    let mut seen = HashSet::new();
    paths.into_iter().filter(|(_, _, key, _)| seen.insert(*key)).take(32)
        .map(|(_, source, _, path)| (source, path.clone())).collect()
}

pub(super) fn merge(
    samples: &mut Vec<LiveSample>,
    now: i64,
    tasks: &mut super::activity::Activity,
) {
    if let Ok(mut monitor) = MONITOR.get_or_init(Default::default).lock() {
        monitor.merge(samples, now, tasks);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::speed_hud::aggregate_live;
    use serde_json::json;
    use std::io::Write;

    fn event(kind: &str, ts: i64, p: Value) -> Value {
        json!({"type":kind,"timestamp":chrono::DateTime::from_timestamp_millis(ts).unwrap().to_rfc3339(),"payload":p})
    }
    fn history() -> LiveSample {
        LiveSample {
            source: "codex".into(),
            session_key: "codex:a".into(),
            request_id: String::new(),
            origin_ms: None,
            model_id: "gpt-test".into(),
            provider: "codex".into(),
            start_ms: 90000,
            end_ms: 95000,
            tokens: 500.,
            provisional: false,
            unfinalized: false,
            ttft_ms: None,
            generation: false,
        }
    }
    #[test]
    fn reference_order_limits_and_expiry() {
        let mut samples = vec![history(); 4];
        samples[3].tokens = 20_000.;
        samples[1].tokens = 200.;
        samples[1].start_ms = 93000;
        assert_eq!(
            reference(&samples, "codex:a", "codex", "gpt-test", 100000),
            Some(100.)
        );
        samples[3].provisional = true;
        assert_eq!(
            reference(&samples, "codex:b", "claude", "gpt-test", 100000),
            Some(100.)
        );
        assert_eq!(
            reference(&samples, "codex:b", "codex", "new", 100000),
            Some(100.)
        );
        assert_eq!(
            reference(&samples, "codex:a", "codex", "gpt-test", 2_000_000),
            None
        );
        assert_eq!(
            reference(&samples[3..], "codex:a", "codex", "gpt-test", 100000),
            None
        );
    }

    #[test]
    fn reads_growing_logs_with_stale_write_times() {
        use ruzstd::encoding::{compress, CompressionLevel};

        let now = chrono::Utc::now().timestamp_millis();
        let old = UNIX_EPOCH + std::time::Duration::from_millis((now - STALE - 1_000) as u64);
        let start = now - 2_000;
        let end = now - 250;
        let mut claude_reply = event("assistant", end, Value::Null);
        claude_reply["message"] = json!({
            "id":"reply", "model":"test", "stop_reason":"end_turn",
            "usage":{"output_tokens":175}
        });
        for (source, first, last) in [
            (
                "codex",
                event("event_msg", start, json!({"type":"user_message"})),
                event("token_usage_record", end, json!({
                    "model":"test", "thread_id":"a", "response_id":"reply",
                    "usage":{"output_tokens":175}
                })),
            ),
            ("claude", event("user", start, Value::Null), claude_reply),
            (
                "dsh",
                json!({"type":"step/start", "time":start}),
                json!({"type":"assistant/message", "time":end, "data":{
                    "message":{"id":"reply", "source":{"model":"test"}},
                    "usage":{"outputTokens":175}
                }}),
            ),
            (
                "copilot",
                event("user.message", start, Value::Null),
                event("assistant.message_delta", end, Value::Null),
            ),
        ] {
            let mut file = tempfile::NamedTempFile::new().unwrap();
            let path = file.path().to_owned();
            let mut monitor = Monitor::default();
            let mut write = |event: Value| {
                let line = format!("{event}\n");
                if source == "dsh" {
                    compress(line.as_bytes(), &mut file, CompressionLevel::Uncompressed);
                } else {
                    file.write_all(line.as_bytes()).unwrap();
                }
                file.as_file()
                    .set_times(fs::FileTimes::new().set_modified(old))
                    .unwrap();
            };
            write(first);
            assert_eq!(
                live_log_len(&mut monitor.logs, &path, source, now - 500),
                None,
                "{source}"
            );
            write(last);
            assert!(
                live_log_len(&mut monitor.logs, &path, source, now).is_some(),
                "{source}"
            );

            monitor.paths.insert(path.clone(), (source, format!("{source}:a")));
            monitor.checked = now;
            let mut samples = Vec::new();
            let mut activity = super::super::activity::Activity::default();
            monitor.merge(&mut samples, now, &mut activity);
            if source == "copilot" {
                assert!(samples.is_empty());
                assert_eq!(activity.finish(&mut []).sessions.len(), 1);
            } else {
                assert_eq!(samples.len(), 1, "{source}");
                assert!(aggregate_live(&samples, now, LIVE_WINDOW_MS).2 > 0., "{source}");
            }
            assert_eq!(
                live_log_len(&mut monitor.logs, &path, source, now + STALE + 1),
                None,
                "{source}"
            );
        }
    }

    #[test]
    fn tail_does_not_erase_independent_overlapping_imports() {
        let mut file = tempfile::NamedTempFile::new().unwrap();
        let now = chrono::Utc::now().timestamp_millis();
        let mut m = Monitor::default();
        m.checked = now;
        m.paths
            .insert(file.path().to_owned(), ("codex", "codex:a".into()));
        let input = event("event_msg", now - 3000, json!({"type":"user_message"}));
        let done = event(
            "token_usage_record",
            now - 500,
            json!({"model":"gpt-test","thread_id":"a","response_id":"native","usage":{"output_tokens":250}}),
        );
        writeln!(file, "{input}\n{done}").unwrap();
        let replica = LiveSample {
            request_id: "event:1:42".into(),
            start_ms: now - 3000,
            end_ms: now - 500,
            tokens: 250.,
            ..history()
        };
        let other = LiveSample {
            request_id: "event:2:43".into(),
            start_ms: now - 2500,
            end_ms: now - 300,
            tokens: 110.,
            ..history()
        };
        let mut samples = vec![replica, other];
        m.merge(&mut samples, now, &mut Default::default());
        assert_eq!(samples.len(), 2);
        assert_eq!(aggregate_live(&samples, now, 3000).2, 120.);
    }

    #[test]
    fn incremental_codex_tool_gap_completion_and_no_double_count() {
        let mut file = tempfile::NamedTempFile::new().unwrap();
        let now = chrono::Utc::now().timestamp_millis();
        let mut m = Monitor::default();
        m.paths
            .insert(file.path().to_owned(), ("codex", "codex:a".into()));
        let start = now - 12000;
        let input = event("event_msg", start, json!({"type":"user_message"}));
        let done = event(
            "token_usage_record",
            start + 5000,
            json!({"model":"gpt-test","thread_id":"a","response_id":"a1","usage":{"output_tokens":500}}),
        );
        writeln!(file, "{input}\n{done}").unwrap();
        let mut read = |t: i64| {
            m.checked = t;
            let mut samples = vec![LiveSample {
                start_ms: start,
                end_ms: start + 5000,
                ..history()
            }];
            m.merge(&mut samples, t, &mut Default::default());
            aggregate_live(&samples, t, 3000)
        };
        assert_eq!(read(start + 5000).2, 100.);
        assert_eq!(read(start + 8100).2, 0.);
        let next = event(
            "response_item",
            start + 8200,
            json!({"type":"function_call_output"}),
        );
        write!(file, "{next}").unwrap();
        assert_eq!(read(start + 8700).2, 0.); // unterminated line
        writeln!(file).unwrap();
        let (_, _, r, est) = read(start + 9700);
        assert_eq!(r, 50.);
        assert!(est);
        assert_eq!(read(start + 11200).2, 100.);
        let done = event(
            "token_usage_record",
            start + 12200,
            json!({"model":"gpt-test","response_id":"a2","usage":{"output_tokens":240}}),
        );
        writeln!(file, "{done}\n{done}").unwrap();
        let (_, _, r, est) = read(start + 12200);
        assert_eq!(r, 60.);
        assert!(!est);
        assert_eq!(read(start + 15200).2, 0.);
    }

    #[test]
    fn crew_dispatch_survives_tool_output_and_resolves_only_its_child() {
        let mut parent = tempfile::NamedTempFile::new().unwrap();
        let mut child = tempfile::NamedTempFile::new().unwrap();
        let now = chrono::Utc::now().timestamp_millis();
        let mut monitor = Monitor::default();
        monitor.paths.insert(parent.path().to_owned(), ("codex", "codex:parent".into()));
        monitor.paths.insert(child.path().to_owned(), ("codex", "codex:secret".into()));
        writeln!(parent, "{}", event("turn_context", now, json!({"model":"gpt"}))).unwrap();
        let spawn = event("response_item", now, json!({
            "type":"function_call","name":"spawn_agent","arguments":"private prompt","call_id":"a"
        }));
        writeln!(parent, "{spawn}\n{spawn}").unwrap();
        let response = event("response_item", now+10, json!({
            "type":"function_call_output","call_id":"a","output":json!({"agent_id":"secret"}).to_string()
        }));
        writeln!(parent, "{response}").unwrap();
        writeln!(child, "{}", event("turn_context", now, json!({"model":"mini"}))).unwrap();
        for age in [500, DISPATCH_MS+1] {
            monitor.checked = now+age;
            let mut tasks = super::super::activity::Activity::default();
            monitor.merge(&mut vec![], now+age, &mut tasks);
            if age > DISPATCH_MS {
                assert!(tasks.delegations.is_empty());
            } else {
                assert_eq!(tasks.delegations.len(), 1);
                let d = &tasks.delegations[0];
                assert_eq!(d.target.as_deref(), Some("mini"));
                assert_eq!(d.model, "gpt");
                assert_eq!(d.at, now);
                let text = serde_json::to_string(d).unwrap();
                assert!(!text.contains("secret") && !text.contains("private prompt"));
            }
        }
    }

    #[test]
    fn crew_dispatch_no_target_guess_and_failed_spawn_is_dropped() {
        let mut s = Stream::default();
        s.event("claude","claude:b",&event("assistant",12000,json!({})));
        s.event("claude","claude:b",&json!({
            "type":"assistant","timestamp":"2026-01-01T00:00:00Z",
            "message":{"model":"sonnet","content":[{"type":"text"},{"type":"tool_use","name":"Agent","id":"x"}]}
        }));
        assert_eq!(s.dispatches.len(),1);
        assert_eq!(s.dispatches[0].model, "sonnet");
        assert!(s.dispatches[0].child.is_none());
        s.spawn_result(&json!({"call_id":"wrong","output":{"agent_id":"other"}}));
        assert!(s.dispatches[0].child.is_none());
        s.spawn_result(&json!({"call_id":"x","output":{"error":"aborted"}}));
        assert!(s.dispatches.is_empty());
    }

    #[test]
    fn task_survives_tool_gap_and_ends_without_output() {
        let mut file = tempfile::NamedTempFile::new().unwrap();
        let now = chrono::Utc::now().timestamp_millis();
        let mut m = Monitor::default();
        m.paths
            .insert(file.path().to_owned(), ("codex", "codex:a".into()));
        for (offset, kind, ty, want) in [
            (0, "event_msg", "task_started", (1, 0)),
            (200, "response_item", "reasoning", (1, 1)),
            (500, "response_item", "function_call", (1, 0)),
            (30500, "event_msg", "exec_command_begin", (1, 0)),
            (31000, "event_msg", "task_complete", (0, 0)),
        ] {
            let ts = now + offset;
            writeln!(file, "{}", event(kind, ts, json!({"type":ty}))).unwrap();
            m.checked = ts;
            let mut tasks = Default::default();
            let mut samples = vec![history()];
            samples[0].end_ms = now - 5000;
            samples[0].start_ms = now - 7000;
            m.merge(&mut samples, ts, &mut tasks);
            if ty == "exec_command_begin" {
                assert_eq!(aggregate_live(&samples, ts, 3000).2, 0.);
            }
            let keys = tasks.finish(&mut []);
            assert_eq!(keys.actions.len(),want.0);
            if ty == "exec_command_begin" { assert_eq!(keys.actions[0].kind,"shell"); }
            assert_eq!((keys.sessions.len(), keys.streams.len()), want, "{ty}");
        }
    }

    #[test]
    fn dsh_step_includes_wait_and_stops_for_tools() {
        let mut s = Stream::default();
        s.event("dsh", "dsh:b", &json!({"type":"step/start","time":12000}));
        assert!(s.generating);
        s.event("dsh","dsh:b",&json!({"type":"event","event":{"type":"assistant/message","time":16000,"data":{"message":{"source":{"model":"deepseek"}},"usage":{"outputTokens":200}}}}));
        assert!(!s.generating);
        assert_eq!(
            aggregate_live(&[s.completed[0].clone()], 16000, 3000).2,
            50.
        );
    }

    #[test]
    fn claude_partial_usage_is_not_a_measured_rate() {
        let mut stream = Stream::default();
        stream.begin(101_000);
        let mut msg = event("assistant", 103_000, Value::Null);
        msg["message"] = json!({
            "id":"part", "model":"gpt-test", "usage":{"output_tokens":8},
            "content":[{"type":"tool_use"}]
        });
        stream.event("claude", "claude:b", &msg);
        assert!(!stream.generating);
        let partial = stream.partial.clone().unwrap();
        let mut samples = vec![partial.clone()];
        estimate_unfinalized(&mut samples, 103_000);
        assert_eq!(samples[0].tokens, 0.);
        samples.push(LiveSample {
            tokens: 250.,
            ..history()
        });
        estimate_unfinalized(&mut samples, 103_000);
        assert_eq!(samples[0].tokens, 100.);
        assert!(samples[0].provisional);
        msg["message"]["stop_reason"] = json!("tool_use");
        msg["message"]["usage"]["output_tokens"] = json!(70);
        stream.event("claude", "claude:b", &msg);
        assert!(stream.partial.is_none());
        assert_eq!(stream.completed.len(), 1);
        assert_eq!(stream.completed[0].tokens, 70.);
    }

    #[test]
    fn codex_tail_without_request_start_does_not_invent_half_second() {
        let mut stream = Stream::default();
        stream.event(
            "codex",
            "codex:a",
            &event("response_item", 10000, json!({"type":"reasoning"})),
        );
        stream.event(
            "codex",
            "codex:a",
            &event(
                "token_usage_record",
                10001,
                json!({"model":"gpt-test","usage":{"output_tokens":300}}),
            ),
        );
        assert!(stream.completed.is_empty());
    }

    #[test]
    fn copilot_tool_and_shutdown_are_not_output() {
        let mut s = Stream::default();
        for (kind, busy, output) in [
            ("user.message", true, false),
            ("assistant.message_delta", true, true),
            ("tool.execution_start", true, false),
            ("session.shutdown", false, false),
        ] {
            s.event("copilot", "copilot:x", &event(kind, 20000, Value::Null));
            assert_eq!(s.task, Some(busy));
            assert_eq!(s.first.is_some(), output);
        }
    }

    #[test]
    fn claude_turn_end_stops_provisional_output() {
        let mut s = Stream::default();
        s.begin(10_000);
        let mut end = event("system", 12_000, Value::Null);
        end["subtype"] = json!("turn_duration");
        s.event("claude", "claude:a", &end);
        assert_eq!(s.task, Some(false));
        assert!(!s.generating && s.pending.is_none());
    }

    #[test]
    fn claude_no_activity_after_api_error() {
        let mut s = Stream::default();
        s.event(
            "claude",
            "claude:b",
            &event("api-request", 10000, Value::Null),
        );
        assert!(s.generating);
        let mut error = event("system", 12000, Value::Null);
        error["subtype"] = json!("api_error");
        s.event("claude", "claude:b", &error);
        assert!(!s.generating);
    }

    #[test]
    #[ignore = "read-only local snapshot series"]
    fn live_series() {
        for _ in 0..20 {
            let start = std::time::Instant::now();
            let snap = super::super::collect_snapshot(chrono::Utc::now().timestamp_millis());
            println!(
                "{} ms  {:.1} tok/s  {} sessions  estimate={}",
                start.elapsed().as_millis(),
                snap.total_tps,
                snap.active_sessions,
                snap.estimated
            );
            std::thread::sleep(
                std::time::Duration::from_millis(500).saturating_sub(start.elapsed()),
            );
        }
    }
}
