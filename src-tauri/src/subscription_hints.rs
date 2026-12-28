//! Read-only suggestions for the subscription book. Only display metadata crosses IPC.
pub(crate) mod drafts;
mod sources;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use serde::Serialize;
use serde_json::Value;
pub(crate) use sources::{brand, identified, observe_provider, observe_zai, scope, scoped};

#[derive(Clone, Serialize)]
pub struct SubscriptionHint {
    pub source: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub row: Option<usize>,
    pub plan: String,
    pub until: Option<i64>,
    // Display only. Never consumed by the book's expiry() or reminder scheduler.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub previous_until: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cached_status: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub marker: Option<String>,
    #[serde(skip)]
    pub scope: Option<String>,
    pub observed: i64,
}

// Bind a preview to one login without disclosing a durable account identifier to the webview.
pub fn marker(scope: &str) -> String {
    static SESSION: std::sync::OnceLock<uuid::Uuid> = std::sync::OnceLock::new();
    let salt = SESSION.get_or_init(uuid::Uuid::new_v4).to_string();
    let key = crate::login_cache::digest(&[&salt, scope]);
    URL_SAFE_NO_PAD.encode(&key[..16])
}

fn codex(account: &str, plan: String, until: Option<i64>, observed: i64) -> SubscriptionHint {
    let scope = crate::codex_quota_analysis::account_scope(account);
    SubscriptionHint {
        source: "codex".into(),
        row: None,
        plan,
        until,
        previous_until: None,
        cached_status: None,
        observed,
        marker: Some(marker(&scope)),
        scope: Some(scope),
    }
}

// Older tokens can still describe the prior tier after an upgrade. Never carry its expiry over.
pub fn codex_hint(
    account: &str,
    tokens: [Option<SubscriptionHint>; 2],
    live: Option<(String, i64)>,
) -> Option<SubscriptionHint> {
    if account.trim().is_empty() {
        return None;
    }
    let mut best = tokens
        .iter()
        .flatten()
        .max_by_key(|h| (h.observed, h.until.is_some()))
        .cloned();
    // Access tokens can be newer than the ID token but omit the subscription field.
    if let Some(h) = &mut best {
        if h.until.is_none() {
            h.until = tokens
                .iter()
                .flatten()
                .find(|t| {
                    t.scope == h.scope && t.plan.eq_ignore_ascii_case(&h.plan) && t.until.is_some()
                })
                .and_then(|t| t.until);
        }
    }
    if let Some((plan, observed)) = live {
        if let Some(plan) = plan_label(&plan) {
            if best.as_ref().is_none_or(|h| observed >= h.observed) {
                let until = best
                    .as_ref()
                    .filter(|h| h.plan.eq_ignore_ascii_case(&plan))
                    .and_then(|h| h.until);
                best = Some(codex(account, plan, until, observed));
            }
        }
    }
    best
}

pub(crate) fn codex_local(
    account: &str,
    id: Option<&str>,
    access: &str,
    now: i64,
    live: Option<(String, i64)>,
) -> Option<SubscriptionHint> {
    let parse = |token: &str| codex_claims(token, account, now);
    let mut hint = codex_hint(account, [id.and_then(parse), parse(access)], live)?;
    // A recently expired ID token cannot establish a login, tier or synced date.
    // Only show its explicit subscription field alongside an independent current match.
    if hint.until.is_none() {
        hint.previous_until = id
            .and_then(|t| claims_at(t, account, now, now.saturating_sub(7 * 86_400_000)))
            .filter(|old| {
                old.observed > 0
                    && old.observed <= hint.observed
                    && old.plan.eq_ignore_ascii_case(&hint.plan)
            })
            .and_then(|old| old.until);
    }
    Some(hint)
}

// Explicit local diagnostic. Print field availability only, never identifiers or credentials.
#[test]
#[ignore = "reads this machine's local subscription metadata"]
fn local_subscription_availability() {
    for hint in subscription_hints(true, true, None, None) {
        println!(
            "{}: local plan available, expiry available={}",
            hint.hint.source,
            hint.hint.until.is_some()
        );
    }
}

fn plan_label(s: &str) -> Option<String> {
    let s = s.trim();
    (!s.is_empty()
        && !matches!(s.to_ascii_lowercase().as_str(), "unknown" | "none" | "-")
        && s.len() <= 40
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || " _-+".contains(c)))
    .then(|| s.to_owned())
}

// The local claims are hints, never used to authenticate or modify a subscription.
// A sign-in expiry is unrelated to a subscription expiry.
pub(crate) fn codex_claims(token: &str, account: &str, now: i64) -> Option<SubscriptionHint> {
    claims_at(token, account, now, now)
}

fn claims_at(token: &str, account: &str, now: i64, min_exp: i64) -> Option<SubscriptionHint> {
    let mut parts = token.split('.');
    let payload = parts.nth(1)?;
    if payload.len() > 65_536 || parts.next()?.is_empty() || parts.next().is_some() {
        return None;
    }
    let body: Value = serde_json::from_slice(&URL_SAFE_NO_PAD.decode(payload).ok()?).ok()?;
    if body.get("exp")?.as_i64()? <= min_exp / 1000 {
        return None;
    }
    let auth = body.get("https://api.openai.com/auth")?;
    if account.is_empty() || auth.get("chatgpt_account_id")?.as_str()? != account {
        return None;
    }
    let plan = plan_label(auth.get("chatgpt_plan_type")?.as_str()?)?;
    let until = auth
        .get("chatgpt_subscription_active_until")
        .and_then(crate::cookie_util::parse_time_flexible)
        .filter(|t| *t > now && *t < 7_289_654_400_000);
    let issued = body
        .get("iat")
        .and_then(Value::as_i64)
        .unwrap_or(0)
        .checked_mul(1000)?;
    if issued < 0 || issued > now + 60_000 {
        return None;
    }
    Some(codex(account, plan, until, issued))
}

pub(crate) fn current(sources: &[String]) -> Vec<SubscriptionHint> {
    sources::collect(sources, None)
}

fn claude_status() -> &'static str {
    match crate::claude::config_root().join(".credentials.json").try_exists() {
        Ok(true) => "local",
        // On macOS the live lookup can also use the system Keychain.
        Ok(false) if !cfg!(target_os = "macos") => "missing",
        _ => "unverified",
    }
}

fn kimi_status() -> &'static str {
    if crate::kimi::has_local_translation_login() {
        return "local";
    }
    // An expired or unreadable CLI login is a real error. It must not be
    // silently skipped or replaced with a different saved account.
    match std::fs::read_dir(crate::kimi::kimi_code_root().join("credentials")) {
        Ok(mut entries) => {
            if entries.any(|e| e.map_or(true, |f| f.path().extension().is_some_and(|s| s == "json"))) {
                return "unverified";
            }
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(_) => return "unverified",
    }
    match crate::provider_credentials::has_credentials("kimi") {
        Ok(true) => "configured",
        Ok(false) => "missing",
        Err(_) => "unverified",
    }
}

// Probe only visible sources requested by diagnostics or a manual refresh.
// Local presence is not proof that a provider accepted a session.
#[tauri::command(async)]
pub fn subscription_login_status(
    sources: Vec<String>,
) -> std::collections::BTreeMap<String, &'static str> {
    let visible = crate::agent_visibility::load();
    let periods = crate::provider_credentials::active_quota_periods();
    let mut results = std::collections::BTreeMap::new();
    for source in sources {
        if results.contains_key(&source)
            || (brand(&source).is_none() && source != "deepseek")
            || !crate::agent_visibility::is_visible_in(&visible, &source)
        {
            continue;
        }
        let present = |ok| if ok { "local" } else { "missing" };
        let status = match source.as_str() {
            "zai" => crate::quota::plan_login_status(),
            "claude" => claude_status(),
            "codex" => present(crate::codex::codex_home().join("auth.json").is_file()),
            "cursor" => match crate::cursor::load_cursor_config()
                .and_then(|cfg| crate::cursor::resolve_cookie(&cfg))
            {
                Ok(_) => "local",
                Err(e) if e.contains("登录格式") => "unsupported",
                Err(e) if e.contains("登录已过期") => "expired",
                Err(e) if e.contains("未找到") => "missing",
                Err(_) => "unverified",
            },
            "kimi" => kimi_status(),
            _ if periods.get(&source).is_some_and(|p| !p.is_empty()) => "configured",
            "minimax" => present(crate::minimax::has_local_translation_login()),
            _ => "unknown",
        };
        results.insert(source, status);
    }
    results
}

#[tauri::command(async)]
pub fn subscription_hints(
    codex: bool,
    claude: bool,
    sources: Option<Vec<String>>,
    series_ids: Option<Vec<String>>,
) -> Vec<drafts::Preview> {
    let mut requested = sources.unwrap_or_default();
    if codex {
        requested.push("codex".into());
    }
    if claude {
        requested.push("claude".into());
    }
    drafts::previews(sources::collect(&requested, Some(&series_ids.unwrap_or_default())))
}

#[test]
fn newer_claims_win_and_live_tier_cannot_inherit_another_expiry() {
    let stale = codex("demo", "plus".into(), Some(25), 1);
    let recent = codex("demo", "pro".into(), Some(35), 3);
    let newer = codex("demo", "pro".into(), None, 4);
    let pair = [Some(recent.clone()), Some(newer)];
    assert_eq!(codex_hint("demo", pair, None).unwrap().until, Some(35));
    let both = [Some(stale), Some(recent)];
    let h = codex_hint("demo", both.clone(), Some(("plus".into(), 2))).unwrap();
    assert_eq!((h.plan.as_str(), h.until), ("pro", Some(35)));
    let h = codex_hint("demo", both.clone(), Some(("pro".into(), 4))).unwrap();
    assert_eq!(h.until, Some(35));
    let h = codex_hint("demo", both, Some(("plus".into(), 4))).unwrap();
    assert_eq!(h.until, None);
    assert!(codex_hint("demo", [None, None], Some(("unknown".into(), 4))).is_none());
}

#[test]
fn historical_expiry_requires_a_current_matching_tier_and_is_display_only() {
    let now = 1_700_000_000_000;
    let data = serde_json::json!({"exp": 1_699_999_900, "iat":1_699_999_000, "https://api.openai.com/auth": {
        "chatgpt_account_id":"demo","chatgpt_plan_type":"prolite",
        "chatgpt_subscription_active_until":"2028-01-01T00:00:00Z"
    }});
    let token = format!(
        "header.{}.signature",
        URL_SAFE_NO_PAD.encode(data.to_string())
    );
    let preview = |account, plan: &str, at| {
        codex_local(account, Some(&token), "", at, Some((plan.into(), at))).unwrap()
    };
    let h = preview("demo", "prolite", now);
    assert_eq!(h.previous_until, Some(1_830_297_600_000));
    assert!(h.until.is_none());
    assert!(codex_local("demo", Some(&token), "", now, None).is_none());
    assert!(preview("other", "prolite", now).previous_until.is_none());
    assert!(preview("demo", "plus", now).previous_until.is_none());
    assert!(preview("demo", "prolite", now + 7 * 86_400_000)
        .previous_until
        .is_none());
}

#[test]
fn subscription_claims_require_current_account_and_ignore_login_expiry() {
    let token = |until: Value| {
        let data = serde_json::json!({"exp": 2_000_000_000, "https://api.openai.com/auth": {
            "chatgpt_account_id": "demo", "chatgpt_plan_type": "plus",
            "chatgpt_subscription_active_until": until, "other": "ignored"
        }});
        format!(
            "header.{}.signature",
            URL_SAFE_NO_PAD.encode(data.to_string())
        )
    };
    let jwt = token(serde_json::json!("2028-01-01T00:00:00Z"));
    let now = 1_700_000_000_000;
    let hint = codex_claims(&jwt, "demo", now).unwrap();
    let marker = hint.marker.clone().unwrap();
    assert_ne!(marker, crate::codex_quota_analysis::account_scope("demo"));
    assert_eq!(
        serde_json::to_value(&hint).unwrap(),
        serde_json::json!({
            "source":"codex", "plan":"plus", "until":1_830_297_600_000_i64, "marker":marker, "observed":0
        })
    );
    let upgraded = codex_hint("demo", [Some(hint), None], Some(("pro".into(), now))).unwrap();
    assert_eq!(upgraded.marker.unwrap(), marker);
    assert_eq!(upgraded.plan, "pro");
    assert!(upgraded.until.is_none());
    assert!(codex_claims(&jwt, "wrong", now).is_none());
    assert!(codex_claims(&jwt, "demo", 2_000_000_000_000).is_none());
    assert_eq!(
        codex_claims(&token(Value::Null), "demo", now)
            .unwrap()
            .until,
        None
    );
}
