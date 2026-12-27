//! The desktop cache is not proof of an active subscription or an online login.
use super::*;
use crate::subscription_hints::SubscriptionHint;

pub(super) fn normalize_login(value: &str) -> Option<String> {
    let json = serde_json::from_str::<serde_json::Value>(value).ok();
    let token = match &json {
        Some(v) => v.as_str().or_else(|| v.get("accessToken")?.as_str())?,
        None => value,
    }
    .trim();
    let token = token.strip_prefix("Bearer ").unwrap_or(token).trim();
    // Only pass compact, three-part JWTs through the existing sign-in path.
    let mut parts = token.split('.');
    for _ in 0..3 {
        let part = parts.next()?;
        if part.is_empty()
            || !part
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"-_=".contains(&c))
        {
            return None;
        }
    }
    parts.next().is_none().then(|| token.to_owned())
}

pub(crate) fn cached_membership() -> Option<SubscriptionHint> {
    if load_cursor_config().ok()?.cookie_source == "manual" {
        return None;
    }
    let db =
        Connection::open_with_flags(cursor_db_path()?, OpenFlags::SQLITE_OPEN_READ_ONLY).ok()?;
    cached_fields(&db)
}

fn cached_fields(db: &Connection) -> Option<SubscriptionHint> {
    // Read the two non-secret fields in one snapshot. Never send local account identifiers to IPC.
    let (tier, status): (String,String) = db.query_row(
        "SELECT m.value, s.value FROM ItemTable m, ItemTable s
         WHERE m.key='cursorAuth/stripeMembershipType' AND s.key='cursorAuth/stripeSubscriptionStatus'
         AND EXISTS(SELECT 1 FROM ItemTable WHERE key='cursorAuth/cachedEmail' AND length(trim(value))>0)",
        [], |row| Ok((row.get(0)?, row.get(1)?))
    ).ok()?;
    let tier = tier.trim().trim_matches('"').to_ascii_lowercase();
    if membership_tier(Some(&tier)) == MembershipTier::Unknown {
        return None;
    }
    let status = status.trim().trim_matches('"');
    let known = [
        "active", "unpaid", "canceled", "past_due", "trialing", "inactive", "expired",
    ];
    let status = known
        .into_iter()
        .find(|s| s.eq_ignore_ascii_case(status))
        .unwrap_or("unknown");
    Some(SubscriptionHint {
        source: "cursor".into(),
        plan: tier,
        cached_status: Some(status),
        row: None,
        marker: None,
        scope: None,
        until: None,
        previous_until: None,
        observed: 0,
    })
}

#[test]
fn accepts_wrapped_logins_and_rejects_opaque_or_malformed_values() {
    for raw in ["a.b.c", r#""a.b.c""#, r#"{"accessToken":"Bearer a.b.c"}"#] {
        assert_eq!(normalize_login(raw).as_deref(), Some("a.b.c"));
    }
    for raw in ["opaque", "a..c", "a.b.c.d", "a.b.c;bad", "{}"] {
        assert!(normalize_login(raw).is_none());
    }
}

#[test]
fn cached_membership_is_never_linkable() {
    let db = Connection::open_in_memory().unwrap();
    db.execute_batch(
        "CREATE TABLE ItemTable (key TEXT PRIMARY KEY,value TEXT);
        INSERT INTO ItemTable VALUES ('cursorAuth/stripeMembershipType','free'),
        ('cursorAuth/stripeSubscriptionStatus','unpaid');",
    )
    .unwrap();
    assert!(cached_fields(&db).is_none());
    db.execute(
        "INSERT INTO ItemTable VALUES('cursorAuth/cachedEmail','example')",
        [],
    )
    .unwrap();
    let h = cached_fields(&db).unwrap();
    assert_eq!(h.cached_status, Some("unpaid"));
    assert!(h.scope.is_none() && h.marker.is_none() && h.until.is_none());
    assert!(!serde_json::to_string(&h).unwrap().contains("example"));
}
