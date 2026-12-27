//! Local subscription observations. Only an explicit billing or expiry field supplies a date.
//! Login periods separate credential generations even when their display names are identical.
use super::{marker, plan_label, SubscriptionHint};
use crate::provider_quota::ProviderQuotaEntry;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use serde_json::Value;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

pub fn brand(provider: &str) -> Option<&'static str> {
    Some(match provider {
        "codex" => "Codex",
        "cursor" => "Cursor",
        "claude" => "Claude",
        "zai" => "Z.ai",
        "gemini" => "Gemini CLI",
        "kimi" => "Kimi Code",
        "kilo" => "Kilo Code",
        "synthetic" => "Synthetic",
        "minimax" => "MiniMax Code",
        "opencodego" => "OpenCode",
        "alibaba" => "通义灵码",
        "qoder" => "Qoder",
        "longcat" => "LongCat",
        "mimo" => "MiMo",
        "stepfun" => "StepFun",
        "grok" => "Grok",
        "alibabatoken" => "百炼Token包",
        _ => return None,
    })
}

pub fn scope(source: &str, ids: &[&str]) -> String {
    let mut fields = vec!["AgentHUD/subscription/v1", source];
    fields.extend_from_slice(ids);
    URL_SAFE_NO_PAD.encode(crate::login_cache::digest(&fields))
}

pub fn identified(
    source: &str,
    ids: &[&str],
    plan: &str,
    until: Option<i64>,
    observed: i64,
) -> Option<SubscriptionHint> {
    if ids.first()?.trim().is_empty() {
        return None;
    }
    scoped(source, scope(source, ids), plan, until, observed)
}

pub fn scoped(
    source: &str,
    scope: String,
    plan: &str,
    until: Option<i64>,
    observed: i64,
) -> Option<SubscriptionHint> {
    brand(source)?;
    let plan = plan.trim();
    if plan.is_empty()
        || plan.chars().count() > 64
        || plan.chars().any(char::is_control)
        || matches!(
            plan.to_ascii_lowercase().as_str(),
            "unknown" | "none" | "n/a" | "-" | "—" | "未知"
        )
    {
        return None;
    }
    let now = chrono::Utc::now().timestamp_millis();
    if observed <= 0 || observed > now + 60_000 {
        return None;
    }
    Some(SubscriptionHint {
        source: source.to_owned(),
        plan: plan.into(),
        row: None,
        previous_until: None,
        cached_status: None,
        until: until.filter(|t| *t > now && *t < 7_289_654_400_000),
        marker: Some(marker(&scope)),
        scope: Some(scope),
        observed,
    })
}

fn text<'a>(v: &'a Value, field: &str) -> Option<&'a str> {
    v.get(field)?
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

fn claude_from(data: &str, profile: &Value, observed: i64) -> Option<SubscriptionHint> {
    let name = plan_label(&crate::claude::subscription_plan(data)?)?;
    let raw: Value = serde_json::from_str(data).ok()?;
    let auth = raw.get("claudeAiOauth")?;
    let account = &profile["oauthAccount"];
    for field in ["accountUuid", "organizationUuid"] {
        if let (Some(a), Some(b)) = (text(auth, field), text(account, field)) {
            if a != b {
                return None;
            }
        }
    }
    let uuid = text(auth, "accountUuid").or_else(|| text(account, "accountUuid"));
    let email = text(account, "emailAddress").map(str::to_ascii_lowercase);
    let org = text(auth, "organizationUuid")
        .or_else(|| text(account, "organizationUuid"))
        .unwrap_or_default();
    // OAuth expiresAt and subscriptionCreatedAt have no billing meaning.
    let until = [
        "nextBillingAt",
        "nextRenewalAt",
        "subscriptionExpiresAt",
        "subscriptionActiveUntil",
    ]
    .iter()
    .find_map(|field| {
        auth.get(*field)
            .or_else(|| account.get(*field))
            .and_then(crate::cookie_util::parse_time_flexible)
    });
    if let Some(id) = uuid.or(email.as_deref()) {
        return identified("claude", &[id, org], &name, until, observed);
    }
    // Keep the existing one-time suggestion when no account identifier is available.
    Some(SubscriptionHint {
        source: "claude".into(),
        plan: name,
        until: None,
        marker: None,
        scope: None,
        row: None,
        previous_until: None,
        cached_status: None,
        observed,
    })
}

fn claude() -> Option<SubscriptionHint> {
    let root = crate::claude::config_root();
    let file = root.join(".credentials.json");
    let home = dirs::home_dir()?;
    let config = if root == home.join(".claude") {
        home.join(".claude.json")
    } else {
        root.join(".claude.json")
    };
    let before = std::fs::metadata(&file).ok()?.modified().ok()?;
    let data = std::fs::read_to_string(&file).ok()?;
    let profile = std::fs::read(config)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or(Value::Null);
    if std::fs::metadata(file).ok()?.modified().ok()? != before {
        return None;
    }
    claude_from(
        &data,
        &profile,
        chrono::DateTime::<chrono::Utc>::from(before).timestamp_millis(),
    )
}

// Provider and Z.ai polling already verified the account before publishing a snapshot.
// Retain only the plan metadata in memory. Do not parse or upload remote history.
type Readings = HashMap<String, SubscriptionHint>;
static RECENT: OnceLock<Mutex<Readings>> = OnceLock::new();
const MAX_AGE: i64 = 15 * 60_000;

fn remember(source: &str, id: &str, observed: i64, hint: Option<SubscriptionHint>) {
    let key = scope(source, &[id]);
    let mut cache = RECENT
        .get_or_init(Default::default)
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    cache.retain(|_, h| h.observed >= observed - MAX_AGE);
    if cache.get(&key).is_some_and(|h| h.observed > observed) {
        return;
    }
    if let Some(h) = hint {
        cache.insert(key, h);
    } else {
        cache.remove(&key);
    }
}

pub(crate) fn observe_zai(snap: &crate::quota_history::QuotaSnapshot) {
    if let Some(account) = snap.account.as_deref() {
        remember(
            "zai",
            account,
            snap.ts,
            identified("zai", &[account], &snap.level, None, snap.ts),
        );
    }
}

fn provider(source: &str, period: &str, entry: &ProviderQuotaEntry) -> Option<SubscriptionHint> {
    if entry.status != "ok" {
        return None;
    }
    // Only the official Go usage endpoint confirms the product. Local estimates
    // also carry a monthly window, but cannot confirm a subscription.
    let plan = match entry.plan_name.as_deref() {
        Some(plan) => plan,
        None if source == "opencodego"
            && entry.credential_id != "local"
            && entry.windows.iter().any(|w| w.key == "monthly" && w.used_percent.is_some()) => "Go",
        None => return None,
    };
    let billing = match source {
        "kilo" => Some("kilo_pass"),
        "grok" => Some("monthly"), // billingCycle.billingPeriodEnd
        _ => None,
    };
    let until = billing.and_then(|key| entry.windows.iter().find(|w| w.key == key)?.resets_at);
    identified(
        source,
        &[period],
        plan,
        until,
        entry.updated_at,
    )
}

pub(crate) fn observe_provider(source: &str, period: &str, entry: &ProviderQuotaEntry) {
    remember(
        source,
        period,
        entry.updated_at,
        provider(source, period, entry),
    );
}

pub(super) fn collect(requested: &[String], series: Option<&[String]>) -> Vec<SubscriptionHint> {
    let visible = crate::agent_visibility::load();
    let wants = |id: &str| {
        requested.iter().any(|p| p == id) && crate::agent_visibility::is_visible_in(&visible, id)
    };
    let now = chrono::Utc::now().timestamp_millis();
    let mut result = Vec::new();
    if wants("codex") {
        result.extend(crate::codex::local_subscription_hint(now));
    }
    if wants("claude") {
        result.extend(claude());
    }
    if wants("cursor") {
        let live = crate::cursor::subscription_plan();
        // Unowned or inconsistent desktop records remain preview-only.
        result.extend(live.or_else(|| {
            crate::cursor::cached_membership().filter(|h| series.is_some() || h.marker.is_some())
        }));
    }
    if wants("gemini") {
        result.extend(crate::gemini::subscription_plan());
    }
    if wants("kimi") {
        result.extend(crate::kimi::subscription_plan());
    }
    let Some(cache) = RECENT.get() else {
        return result;
    };
    let mut active = Vec::new();
    // History contains every Z.ai account, including those signed out moments ago.
    // Verify the current owner again for both previews and background updates.
    if wants("zai") {
        if let Some(fp) = crate::accounts::current_fingerprint() {
            active.push(scope("zai", &[&fp.user_id]));
        }
    }
    let mut grok = None;
    if requested
        .iter()
        .any(|s| crate::provider_quota_history::is_provider_snapshot_source(s) && wants(s))
    {
        let manual = crate::provider_credentials::active_quota_periods();
        for (source, periods) in &manual {
            if wants(source) {
                active.extend(periods.keys().map(|p| scope(source, &[p])));
            }
        }
        for (source, _, period) in crate::provider_login::active() {
            if wants(&source)
                && !(source == "minimax" && manual.get(&source).is_some_and(|m| !m.is_empty()))
            {
                let key = scope(&source, &[&period]);
                if source == "grok" {
                    let Some(account) = crate::grok::subscription_scope(&period) else {
                        continue;
                    };
                    grok = Some((key.clone(), account));
                }
                active.push(key);
            }
        }
    }
    let cache = cache.lock().unwrap_or_else(|e| e.into_inner());
    for (key, h) in cache.iter() {
        if h.observed < now - MAX_AGE || h.observed > now + 60_000 || !active.contains(key) {
            continue;
        }
        let mut row = h.clone();
        row.until = row.until.filter(|t| *t > now);
        result.push(row);
    }
    drop(cache);
    if let Some(series) = series {
        match_rows(&mut result, series);
    }
    if let Some((period, account)) = grok {
        bind_local_account(&mut result, &period, account);
    }
    result
}

fn bind_local_account(result: &mut [SubscriptionHint], period: &str, account: String) {
    if let Some(h) = result
        .iter_mut()
        .find(|h| h.source == "grok" && h.scope.as_deref() == Some(period))
    {
        h.marker = Some(marker(&account));
        h.scope = Some(account);
    }
}

// Resolve only the index of a series already visible in this dashboard. Never
// send an account ID, e-mail, cookie, credential period or a persistent hash.
pub(super) fn match_rows(hints: &mut Vec<SubscriptionHint>, series: &[String]) {
    let rows: HashMap<_, _> = series
        .iter()
        .enumerate()
        .filter_map(|(n, id)| {
            let (source, key) = id.split_once(':')?;
            Some((scope(source, &[key]), n))
        })
        .collect();
    hints.retain_mut(|hint| {
        hint.row = hint.scope.as_ref().and_then(|s| rows.get(s)).copied();
        matches!(
            hint.source.as_str(),
            "codex" | "cursor" | "claude" | "kimi" | "gemini"
        ) || hint.row.is_some()
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn claude_upgrade_keeps_identity_and_never_uses_oauth_deadline() {
        let at = chrono::Utc::now().timestamp_millis();
        let profile = json!({"oauthAccount":{"accountUuid":"person-1","organizationUuid":"org-1","emailAddress":"test@example.invalid"}});
        let mut creds = json!({"claudeAiOauth":{"accessToken":"demo","subscriptionType":"pro","expiresAt":at+86_400_000}});
        let pro = claude_from(&creds.to_string(), &profile, at - 1000).unwrap();
        assert_eq!(pro.until, None);
        assert!(pro.marker.is_some());
        creds["claudeAiOauth"]["accessToken"] = json!("rotated");
        creds["claudeAiOauth"]["rateLimitTier"] = json!("default_claude_max_20x");
        creds["claudeAiOauth"]["nextBillingAt"] = json!(at + 172_800_000);
        let max = claude_from(&creds.to_string(), &profile, at).unwrap();
        assert_eq!(pro.marker, max.marker);
        assert_eq!(max.plan, "Max 20x");
        assert_eq!(max.until, Some(at + 172_800_000));
        let wire = serde_json::to_string(&max).unwrap();
        assert!(
            !wire.contains("person-1")
                && !wire.contains("org-1")
                && !wire.contains("example")
                && !wire.contains("rotated")
        );
        let other = json!({"oauthAccount":{"accountUuid":"person-1","organizationUuid":"org-2"}});
        assert_ne!(
            max.marker,
            claude_from(&creds.to_string(), &other, at).unwrap().marker
        );
        assert!(claude_from(&creds.to_string(), &Value::Null, at)
            .unwrap()
            .marker
            .is_none());
        creds["claudeAiOauth"]["accountUuid"] = json!("unrelated");
        assert!(claude_from(&creds.to_string(), &profile, at).is_none());
    }

    #[test]
    fn local_account_survives_new_history_periods_without_merging_manual_entries() {
        let at = chrono::Utc::now().timestamp_millis();
        let entry = |period: &str| identified("grok", &[period], "SuperGrok", None, at).unwrap();
        let owner = scope("grok", &["local", "user@example.invalid"]);
        let mut hints = vec![entry("first"), entry("second"), entry("third")];
        let manual = hints[2].marker.clone();
        match_rows(
            &mut hints,
            &[
                "grok:second".into(),
                "grok:first".into(),
                "grok:third".into(),
            ],
        );
        bind_local_account(&mut hints, &scope("grok", &["first"]), owner.clone());
        bind_local_account(&mut hints, &scope("grok", &["second"]), owner);
        assert_eq!(hints[0].marker, hints[1].marker);
        assert_eq!(hints[1].row, Some(0));
        assert_eq!(hints[2].marker, manual);
        assert_ne!(hints[0].marker, manual);
    }

    #[test]
    fn scoped_readings_isolate_accounts_and_accept_only_billing_windows() {
        let at = chrono::Utc::now().timestamp_millis();
        let mut entry = ProviderQuotaEntry {
            credential_id: "private".into(),
            label: "shared".into(),
            status: "ok".into(),
            windows: vec![crate::provider_quota::ProviderQuotaWindow {
                key: "monthly".into(),
                title: "window".into(),
                used_percent: Some(40.0),
                used: None,
                total: None,
                unit: None,
                resets_at: Some(at + 86400000),
            }],
            balance: None,
            plan_name: Some("Pro".into()),
            message: None,
            updated_at: at,
        };
        let grok = provider("grok", "one", &entry).unwrap();
        assert!(grok.until.is_some());
        for name in [
            "synthetic",
            "kilo",
            "alibaba",
            "alibabatoken",
            "qoder",
            "stepfun",
            "minimax",
            "mimo",
            "opencodego",
            "longcat",
        ] {
            let reading = provider(name, "one", &entry).unwrap();
            assert_eq!(reading.until, None);
            assert_ne!(reading.marker, grok.marker);
        }
        entry.windows[0].key = "kilo_pass".into();
        let mut hints = vec![
            provider("kilo", "one", &entry).unwrap(),
            provider("kilo", "two", &entry).unwrap(),
        ];
        assert_ne!(hints[0].marker, hints[1].marker);
        assert!(hints[0].until.is_some());
        match_rows(
            &mut hints,
            &["kilo:two".into(), "grok:one".into(), "kilo:one".into()],
        );
        assert_eq!((hints[0].row, hints[1].row), (Some(2), Some(0)));
        entry.status = "expired".into();
        assert!(provider("kilo", "one", &entry).is_none());
        entry.status = "ok".into();
        entry.plan_name = None;
        assert!(provider("kilo", "one", &entry).is_none());
        assert!(provider("opencodego", "one", &entry).is_none());
        entry.windows[0].key = "monthly".into();
        let go = provider("opencodego", "one", &entry).unwrap();
        assert_eq!(go.plan, "Go");
        assert!(go.until.is_none());
        entry.credential_id = "local".into();
        assert!(provider("opencodego", "one", &entry).is_none());
    }
}
