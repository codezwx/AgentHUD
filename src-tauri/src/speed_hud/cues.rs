//! Short-lived local bubble cues. No command output, argument or path enters the wire format.
use serde_json::Value;
use std::collections::VecDeque;

#[derive(Clone, Debug, serde::Serialize)]
pub(super) struct Cue {
    pub source: String,
    pub model: String,
    pub at: i64,
    pub kind: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result: Option<&'static str>,
}

#[derive(Default)]
pub(super) struct Tracker {
    pub files: bool,
    file: Option<Cue>,
    result: Option<Cue>,
    pending: VecDeque<(String, String, &'static str, String)>,
    failed: Option<(String, String)>,
}

fn basename(path: &str) -> Option<String> {
    let name = path.rsplit(['/', '\\']).next()?;
    if name.is_empty()
        || name.starts_with('.')
        || name.len() > 128
        || !name
            .chars()
            .all(|c| c.is_alphanumeric() || " ._-()[]".contains(c))
        || matches!(
            name.to_ascii_lowercase().rsplit('.').next(),
            Some("pem" | "key" | "env" | "pfx" | "p12")
        )
    {
        return None;
    }
    Some(name.into())
}

// Only identify simple commands. A compound shell's last exit code may mask an earlier error.
fn check(cmd: &str) -> Option<&'static str> {
    if cmd.len() > 2048
        || cmd.contains([';', '|', '&', '\n', '\r', '>', '<', '\u{60}', '$', '#'])
        || cmd.split_whitespace().any(|arg| {
            matches!(
                arg,
                "--help" | "-h" | "--version" | "--list" | "--no-run" | "--dry-run"
            )
        })
    {
        return None;
    }
    let mut words = cmd.split_whitespace();
    let first = words.next()?;
    let mut next = words.next().unwrap_or("");
    if matches!(first, "npm" | "yarn" | "pnpm" | "bun") && next == "run" {
        next = words.next()?;
    }
    match (first, next) {
        ("pytest" | "vitest" | "jest", _)
        | ("cargo" | "go" | "dotnet" | "npm" | "pnpm" | "yarn" | "bun", "test") => Some("test"),
        ("cargo" | "go" | "dotnet" | "npm" | "pnpm" | "yarn" | "bun" | "vite", "build") => {
            Some("build")
        }
        ("npm" | "pnpm" | "yarn" | "bun", name) if name.starts_with("test:") => Some("test"),
        _ => None,
    }
}

// Codex rollouts can omit event_msg records. Read only the wrapper receipt,
// never a line copied from the process stdout after the "Output:" delimiter.
fn receipt(output: &Value) -> Option<bool> {
    if let Some(n) = output
        .pointer("/metadata/exit_code")
        .and_then(Value::as_i64)
    {
        return Some(n == 0);
    }
    let text = output.as_str()?;
    if text.starts_with('{') && text.len() <= 32768 {
        let v = serde_json::from_str::<Value>(text).ok()?;
        return v.pointer("/metadata/exit_code")?.as_i64().map(|n| n == 0);
    }
    if !text.starts_with("Chunk ID: ") && !text.starts_with("Wall time: ") {
        return None;
    }
    for line in text.lines().take(6) {
        if line.starts_with("Output:") {
            break;
        }
        if let Some(code) = line.strip_prefix("Process exited with code ") {
            return code.trim().parse::<i32>().ok().map(|n| n == 0);
        }
    }
    None
}

impl Tracker {
    fn start(&mut self, id: &Value, model: &str, cmd: &str) {
        let Some(call) = id.as_str().filter(|s| !s.is_empty() && s.len() <= 256) else {
            return;
        };
        let Some(kind) = check(cmd) else { return };
        self.pending.retain(|(key, ..)| key != call);
        if self.pending.len() >= 12 {
            self.pending.pop_front();
        }
        self.pending.push_back((
            call.into(),
            model.into(),
            kind,
            super::activity::digest("check", model, cmd),
        ));
    }
    fn end(&mut self, source: &str, at: i64, id: &Value, success: Option<bool>) {
        let Some(call) = id.as_str() else { return };
        let Some(i) = self.pending.iter().position(|(key, ..)| key == call) else {
            return;
        };
        let (_, model, kind, hash) = self.pending.remove(i).unwrap();
        let Some(ok) = success else { return };
        let key = (model.clone(), hash);
        let result = if !ok {
            self.failed = Some(key);
            "failed"
        } else if self.failed.as_ref() == Some(&key) {
            self.failed = None;
            "recovered"
        } else {
            "passed"
        };
        self.result = Some(Cue {
            source: source.into(),
            model,
            at,
            kind,
            file: None,
            result: Some(result),
        });
    }
    fn show(&mut self, source: &str, model: &str, at: i64, kind: &'static str, path: Option<&str>) {
        self.file = None;
        if !self.files {
            return;
        }
        if let Some(file) = path.and_then(basename) {
            self.file = Some(Cue {
                source: source.into(),
                model: model.into(),
                at,
                kind,
                file: Some(file),
                result: None,
            });
        }
    }
    pub fn claude(&mut self, model: &str, at: i64, block: &Value) {
        match block["type"].as_str() {
            Some("tool_use") => {
                let input = &block["input"];
                match block["name"].as_str() {
                    Some("Bash") => {
                        self.start(&block["id"], model, input["command"].as_str().unwrap_or(""))
                    }
                    Some("Read") => {
                        self.show("claude", model, at, "read", input["file_path"].as_str())
                    }
                    Some("Edit" | "Write" | "MultiEdit") => {
                        self.show("claude", model, at, "edit", input["file_path"].as_str())
                    }
                    _ => {}
                }
            }
            Some("tool_result") => self.end(
                "claude",
                at,
                &block["tool_use_id"],
                block["is_error"].as_bool().map(|v| !v),
            ),
            _ => {}
        }
    }
    pub fn codex(&mut self, model: &str, at: i64, p: &Value) {
        let id = &p["call_id"];
        match p["type"].as_str() {
            Some("function_call")
                if matches!(p["name"].as_str(), Some("exec_command" | "shell_command")) =>
            {
                let raw = &p["arguments"];
                let parsed = raw
                    .as_str()
                    .filter(|s| s.len() <= 8192)
                    .and_then(|s| serde_json::from_str::<Value>(s).ok());
                let args = parsed.as_ref().unwrap_or(raw);
                if let Some(cmd) = args["cmd"].as_str().or_else(|| args["command"].as_str()) {
                    self.start(id, model, cmd);
                }
            }
            Some("function_call_output") if !self.pending.is_empty() => {
                self.end("codex", at, id, receipt(&p["output"]));
            }
            Some("custom_tool_call") if self.files && p["name"] == "apply_patch" => {
                let mut paths = p["input"]
                    .as_str()
                    .unwrap_or("")
                    .lines()
                    .filter_map(|line| {
                        [
                            "*** Update File: ",
                            "*** Add File: ",
                            "*** Delete File: ",
                            "*** Move to: ",
                        ]
                        .iter()
                        .find_map(|prefix| line.strip_prefix(prefix))
                    });
                let first = paths.next();
                self.show(
                    "codex",
                    model,
                    at,
                    "edit",
                    first.filter(|_| paths.next().is_none()),
                );
            }
            Some("exec_command_begin") => {
                if let Some(parts) = p["command"].as_array() {
                    let cmd = if parts.len() >= 3
                        && matches!(
                            parts[parts.len() - 2].as_str(),
                            Some("-c" | "-lc" | "-Command" | "-command")
                        ) {
                        parts.last().and_then(Value::as_str).unwrap_or("").into()
                    } else if parts.len() <= 60 {
                        parts
                            .iter()
                            .filter_map(Value::as_str)
                            .collect::<Vec<_>>()
                            .join(" ")
                    } else {
                        return;
                    };
                    self.start(id, model, &cmd);
                }
            }
            Some("exec_command_end") => {
                self.end("codex", at, id, p["exit_code"].as_i64().map(|v| v == 0))
            }
            Some("patch_apply_begin") => {
                let name = p["changes"]
                    .as_object()
                    .filter(|m| m.len() == 1)
                    .and_then(|m| m.keys().next())
                    .map(String::as_str);
                self.show("codex", model, at, "edit", name);
            }
            _ => {}
        }
    }
    pub fn append(&mut self, now: i64, cues: &mut Vec<Cue>) {
        if !self.files {
            self.file = None;
        }
        for slot in [&mut self.file, &mut self.result] {
            if let Some(cue) = slot {
                if now.saturating_sub(cue.at) > 4500 {
                    *slot = None;
                } else if cue.at <= now && !cue.model.is_empty() {
                    cues.push(cue.clone());
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn scoped_private_files() {
        let mut t = Tracker::default();
        let read = json!({"type":"tool_use","name":"Read","input":{"file_path":r"C:\private\AgentHUD.tsx"}});
        t.claude("claude", 100, &read);
        assert!(t.file.is_none());
        t.files = true;
        t.claude("claude", 100, &read);
        assert_eq!(
            t.file.as_ref().unwrap().file.as_deref(),
            Some("AgentHUD.tsx")
        );
        assert!(basename("/secret/.env.local").is_none());
        assert!(basename("/tmp/a\u{202e}exe").is_none());
        t.codex(
            "gpt",
            104,
            &json!({"type":"patch_apply_begin","changes":{"D:/secret/a.rs":{},"b":{}}}),
        );
        assert!(t.file.is_none());
        t.codex(
            "gpt",
            105,
            &json!({"type":"patch_apply_begin","changes":{"D:/secret/a.rs":{}}}),
        );
        assert_eq!(t.file.as_ref().unwrap().file.as_deref(), Some("a.rs"));
        t.append(5000, &mut vec![]);
        assert!(t.file.is_none());
    }
    #[test]
    fn rollout_receipts_are_scoped_to_the_envelope() {
        let mut t = Tracker::default();
        assert_eq!(check("cargo test --no-run"), None);
        assert_eq!(
            receipt(&json!("Wall time: 1s\nOutput:\nProcess exited with code 0")),
            None
        );
        t.codex("gpt",100,&json!({"type":"function_call","name":"exec_command","arguments":"{\"cmd\":\"npm test\"}","call_id":"a"}));
        t.codex("gpt",200,&json!({"type":"function_call_output","output":"Chunk ID: aa\nWall time: 1s\nProcess exited with code 1\nOutput:\nprivate","call_id":"a"}));
        let cue = t.result.unwrap();
        assert_eq!(cue.result, Some("failed"));
        assert!(!serde_json::to_string(&cue).unwrap().contains("private"));
    }
    #[test]
    fn strict_receipts() {
        let mut t = Tracker::default();
        assert_eq!(check("cargo test; echo ok"), None);
        assert_eq!(check("echo npm test"), None);
        for (i, exit, expected) in [(1, 1, "failed"), (2, 0, "recovered"), (3, 0, "passed")] {
            t.codex("gpt",i,&json!({"type":"exec_command_begin","call_id":"t","command":["bash","-lc","npm run test:speed-hud"]}));
            t.codex(
                "gpt",
                i,
                &json!({"type":"exec_command_end","call_id":"x","exit_code":0}),
            );
            assert!(t.result.is_none());
            t.codex(
                "gpt",
                i,
                &json!({"type":"exec_command_end","call_id":"t","exit_code":exit}),
            );
            assert_eq!(t.result.take().unwrap().result, Some(expected));
        }
        t.claude(
            "claude",
            8,
            &json!({"type":"tool_use","name":"Bash","id":"id","input":{"command":"cargo build"}}),
        );
        t.claude(
            "claude",
            9,
            &json!({"type":"tool_result","tool_use_id":"id","content":"success"}),
        );
        assert!(t.result.is_none());
    }
}
