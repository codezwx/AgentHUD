//! Read-only suggestions for the subscription book. Only display metadata crosses IPC.
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use serde::Serialize;
use serde_json::Value;

#[derive(Serialize)]
pub struct SubscriptionHint {
    source: &'static str,
    plan: String,
    until: Option<i64>,
}

// Explicit local diagnostic. Print field availability only, never identifiers or credentials.
#[test]
#[ignore = "reads this machine's local subscription metadata"]
fn local_subscription_availability() {
    for hint in subscription_hints(true, true) {
        println!("{}: local plan available, expiry available={}", hint.source, hint.until.is_some());
    }
}

fn plan_label(s: &str) -> Option<String> {
    let s = s.trim();
    (!s.is_empty()
        && s.len() <= 40
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || " _-+".contains(c)))
    .then(|| s.to_owned())
}

// The local claims are hints, never used to authenticate or modify a subscription.
// A sign-in expiry is unrelated to a subscription expiry.
pub(crate) fn codex_claims(token: &str, account: &str, now: i64) -> Option<SubscriptionHint> {
    let mut parts = token.split('.');
    let payload = parts.nth(1)?;
    if payload.len() > 65_536 || parts.next()?.is_empty() || parts.next().is_some() {
        return None;
    }
    let body: Value = serde_json::from_slice(&URL_SAFE_NO_PAD.decode(payload).ok()?).ok()?;
    if body.get("exp")?.as_i64()? <= now / 1000 {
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
    Some(SubscriptionHint {
        source: "codex",
        plan,
        until,
    })
}

#[tauri::command]
pub fn subscription_hints(codex: bool, claude: bool) -> Vec<SubscriptionHint> {
    let mut hints = Vec::new();
    if codex {
        let now = chrono::Utc::now().timestamp_millis();
        if let Some(hint) = crate::codex::local_subscription_hint(now) {
            hints.push(hint);
        }
    }
    if claude {
        if let Some(plan) = crate::claude::local_plan_label().and_then(|p| plan_label(&p)) {
            hints.push(SubscriptionHint {
                source: "claude",
                plan,
                until: None,
            });
        }
    }
    hints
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
    assert_eq!(
        serde_json::to_value(hint).unwrap(),
        serde_json::json!({
            "source":"codex", "plan":"plus", "until":1_830_297_600_000_i64
        })
    );
    assert!(codex_claims(&jwt, "wrong", now).is_none());
    assert!(codex_claims(&jwt, "demo", 2_000_000_000_000).is_none());
    assert_eq!(
        codex_claims(&token(Value::Null), "demo", now)
            .unwrap()
            .until,
        None
    );
}
