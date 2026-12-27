//! Follow the desktop's own membership record without using its login credentials.
//! A desktop reading never establishes an online session, a price or a billing date.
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
    // Read one coherent snapshot. Only check that a login is present. Never
    // return the membership owner to IPC, logs, or the subscription book.
    let (tier, status, owner): (String, String, Option<String>) = db.query_row(
        "SELECT m.value, s.value, (SELECT value FROM ItemTable WHERE key='cursorAuth/stripeMembershipAuthId')
         FROM ItemTable m, ItemTable s
         WHERE m.key='cursorAuth/stripeMembershipType' AND s.key='cursorAuth/stripeSubscriptionStatus'
         AND EXISTS(SELECT 1 FROM ItemTable WHERE key='cursorAuth/cachedEmail' AND length(trim(value))>0)",
        [], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?))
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
    let consistent = match membership_tier(Some(&tier)) {
        MembershipTier::Paid => status == "active",
        MembershipTier::Free => matches!(status, "unpaid" | "inactive" | "active"),
        MembershipTier::Unknown => false,
    };
    if let Some(owner) = owner.as_deref().filter(|s| consistent && valid_owner(s)) {
        let plan = match tier.as_str() {
            "pro_plus" | "pro-plus" | "pro+" => "Pro+",
            "hobby" | "free" => "Free",
            _ => &tier,
        };
        // Separate this source from a manually configured dashboard account.
        // observed is the time we read the desktop, not a server timestamp.
        let mut hint = crate::subscription_hints::identified(
            "cursor",
            &["desktop", owner],
            plan,
            None,
            chrono::Utc::now().timestamp_millis(),
        )?;
        hint.cached_status = Some(status);
        return Some(hint);
    }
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

fn valid_owner(owner: &str) -> bool {
    let Some((issuer, user)) = owner.split_once('|') else {
        return false;
    };
    let valid = |s: &str| {
        s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b))
    };
    (2..=24).contains(&issuer.len())
        && valid(issuer)
        && user
            .strip_prefix("user_")
            .is_some_and(|id| (4..=120).contains(&id.len()) && valid(id))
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
fn anonymous_cache_is_preview_only_and_desktop_follows_one_owner() {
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
    db.execute(
        "INSERT INTO ItemTable VALUES('cursorAuth/stripeMembershipAuthId','issuer|user_1234')",
        [],
    )
    .unwrap();
    let free = cached_fields(&db).unwrap();
    assert_eq!(free.plan, "Free");
    assert!(free.marker.is_some() && free.until.is_none());
    assert!(!serde_json::to_string(&free).unwrap().contains("user_1234"));
    db.execute(
        "UPDATE ItemTable SET value='pro_plus' WHERE key='cursorAuth/stripeMembershipType'",
        [],
    )
    .unwrap();
    assert!(cached_fields(&db).unwrap().marker.is_none()); // unpaid
    db.execute(
        "UPDATE ItemTable SET value='active' WHERE key='cursorAuth/stripeSubscriptionStatus'",
        [],
    )
    .unwrap();
    let paid = cached_fields(&db).unwrap();
    assert_eq!(paid.marker, free.marker);
    assert_eq!(paid.plan, "Pro+");
    assert!(paid.until.is_none());
    db.execute("UPDATE ItemTable SET value='issuer|user_5678' WHERE key='cursorAuth/stripeMembershipAuthId'", []).unwrap();
    assert_ne!(cached_fields(&db).unwrap().marker, paid.marker);
    db.execute(
        "UPDATE ItemTable SET value='invalid' WHERE key='cursorAuth/stripeMembershipAuthId'",
        [],
    )
    .unwrap();
    assert!(cached_fields(&db).unwrap().marker.is_none());
    db.execute(
        "DELETE FROM ItemTable WHERE key='cursorAuth/cachedEmail'",
        [],
    )
    .unwrap();
    assert!(cached_fields(&db).is_none());
}

#[test]
#[ignore = "reads this machine's Cursor membership metadata"]
fn installed_desktop_tier() {
    let first = cached_membership().expect("no desktop membership");
    let again = cached_membership().expect("desktop membership disappeared");
    assert!(first.marker.is_some() && first.scope.is_some() && first.until.is_none());
    assert_eq!(first.marker, again.marker);
    let current = crate::subscription_hints::current(&["cursor".into()]);
    assert!(current
        .iter()
        .any(|h| h.marker == first.marker && h.plan == first.plan));
    println!(
        "Desktop tier {} · stable owner · no billing date",
        first.plan
    );
}
