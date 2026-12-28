//! Keep account ownership independent from the optional local request-log source.
//! Keep its one-way scope in the local book and use a per-process marker over IPC.
use super::*;
use crate::subscription_hints::{brand, marker};

fn legacy_provider() -> String {
    "codex".to_owned()
}

#[derive(Clone, Deserialize, Serialize)]
pub struct Tracking {
    #[serde(default = "legacy_provider")]
    pub(super) provider: String,
    marker: String,
    tier: String,
}

#[derive(Clone, Deserialize, Serialize)]
pub(super) struct Link {
    #[serde(default = "legacy_provider")]
    provider: String,
    scope: String,
    tier: String,
    observed: i64,
    last_until: Option<NaiveDate>,
}

fn expiry(hint: &SubscriptionHint) -> Option<NaiveDate> {
    let date = chrono::DateTime::from_timestamp_millis(hint.until?)?
        .with_timezone(&Local)
        .date_naive();
    (2000..=2200).contains(&date.year()).then_some(date)
}

fn tier_name(raw: &str) -> String {
    let mut name = raw.trim().to_owned();
    if let Some(first) = name.get_mut(..1) {
        first.make_ascii_uppercase();
    }
    name
}

fn default_tier(provider: &str, label: &str) -> Option<String> {
    let rest = label
        .strip_prefix(brand(provider)?)?
        .strip_prefix(' ')?
        .split(" · ")
        .next()?;
    match rest.to_ascii_lowercase().as_str() {
        "plus" | "pro" | "prolite" | "promax" | "free" | "go" | "team" | "business"
        | "enterprise" | "pro_100" | "pro_200" | "pro_500" | "max" | "max 5x" | "max 20x"
        | "pro+" | "ultra" | "premium" | "super" => Some(rest.to_owned()),
        _ => None,
    }
}

impl Book {
    pub(super) fn public_plans(&self) -> Vec<Plan> {
        let mut plans = self.plans.clone();
        for p in &mut plans {
            p.tracking = self.links.get(&p.id).map(|link| Tracking {
                provider: link.provider.clone(),
                marker: marker(&link.scope),
                tier: tier_name(&link.tier),
            });
        }
        plans
    }

    pub(super) fn bind(
        &mut self,
        id: &str,
        request: &Tracking,
        hints: &[SubscriptionHint],
        importing: bool,
    ) -> Result<(), String> {
        let h = hints
            .iter()
            .find(|h| {
                h.source == request.provider
                    && brand(&h.source).is_some()
                    && h.marker.as_ref() == Some(&request.marker)
                    && h.plan.eq_ignore_ascii_case(&request.tier)
            })
            .ok_or("login changed")?;
        // Free can flag a downgrade on an existing link, never create a paid one.
        if h.source == "cursor" && matches!(h.plan.to_ascii_lowercase().as_str(), "free" | "hobby") {
            return Err("free membership".into());
        }
        let scope = h.scope.as_ref().ok_or("missing account")?;
        let p = self
            .plans
            .iter()
            .find(|p| p.id == id && p.status == Status::Active)
            .ok_or("invalid plan")?;
        if self.links.contains_key(id) || self.links.values().any(|l| l.scope == *scope) {
            return Err("already linked".into());
        }
        // A manual date entered in the import dialog takes precedence over that same sample.
        let previous = if importing {
            None
        } else {
            default_tier(&h.source, &p.label)
        };
        self.links.insert(
            id.to_owned(),
            Link {
                provider: h.source.clone(),
                scope: scope.clone(),
                tier: previous.unwrap_or_else(|| h.plan.clone()),
                observed: 0,
                last_until: if importing { expiry(h) } else { None },
            },
        );
        self.observe(h);
        self.links.get_mut(id).unwrap().observed = h.observed;
        Ok(())
    }

    fn observe(&mut self, h: &SubscriptionHint) -> bool {
        let Some(scope) = &h.scope else { return false };
        let Some((id, link)) = self
            .links
            .iter_mut()
            .find(|(_, l)| &l.scope == scope && l.provider == h.source)
        else {
            return false;
        };
        let Some(p) = self
            .plans
            .iter_mut()
            .find(|p| p.id == *id && p.status == Status::Active)
        else {
            return false;
        };
        let changed = !link.tier.eq_ignore_ascii_case(&h.plan);
        // An upgrade can reset the billing cycle. Until a matching expiry arrives,
        // retain the previous date for history only and suspend its reminders.
        let new_cycle = changed || p.review_date;
        let date = expiry(h).filter(|d| new_cycle || Some(*d) > link.last_until);
        if h.observed < link.observed
            || (changed && link.observed > 0 && h.observed == link.observed)
        {
            return false;
        }
        if !changed && date.is_none() {
            return false;
        }
        let advance = date.filter(|d| *d > p.renewal || new_cycle);
        if changed || advance.is_some() {
            p.record(Action::Sync);
        }
        if changed {
            if let Some(prefix) = brand(&link.provider) {
                let (name, suffix) = p.label.split_once(" · ").unwrap_or((&p.label, ""));
                let render = |tier: &str| {
                    if tier.to_lowercase().starts_with(&prefix.to_lowercase()) {
                        tier.to_string()
                    } else {
                        format!("{prefix} {}", tier_name(tier))
                    }
                };
                if name.eq_ignore_ascii_case(&render(&link.tier)) {
                    let mut label = render(&h.plan);
                    if !suffix.is_empty() {
                        label.push_str(" · ");
                        label.push_str(suffix);
                    }
                    if label.chars().count() <= 48 {
                        p.label = label;
                    }
                }
            }
            // The new tier is known, its paid price is not. Retain the old amount for review.
            p.review_price = true;
            p.review_date = date.is_none()
                && (link.last_until.is_some() || matches!(h.source.as_str(), "codex" | "cursor"));
            link.tier = h.plan.clone();
        }
        if let Some(day) = advance {
            p.review_date = false;
            p.renewal = day;
            p.anchor = None;
        }
        if date.is_some() {
            link.last_until = date;
        }
        link.observed = h.observed;
        true
    }

    pub(super) fn refresh(&mut self) -> Result<(), String> {
        let providers: Vec<_> = self
            .plans
            .iter()
            .filter(|p| p.status == Status::Active)
            .filter_map(|p| self.links.get(&p.id).map(|l| l.provider.clone()))
            .collect();
        if providers.is_empty() {
            return Ok(());
        }
        let hints = current(&providers);
        if !hints.is_empty() {
            let mut next = self.clone();
            let mut changed = false;
            for hint in &hints {
                changed |= next.observe(hint);
            }
            if changed {
                next.save()?;
                *self = next;
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    fn hint(account: &str, plan: &str, month: u32, observed: i64) -> SubscriptionHint {
        let when = Local.with_ymd_and_hms(2029, month, 12, 12, 0, 0).unwrap();
        SubscriptionHint {
            source: "codex".into(),
            row: None,
            previous_until: None,
            cached_status: None,
            plan: plan.into(),
            until: Some(when.timestamp_millis()),
            marker: Some(marker(account)),
            scope: Some(account.into()),
            observed,
        }
    }
    fn plus() -> SubscriptionHint {
        hint("private-local-scope", "plus", 1, 10)
    }
    fn request(h: &SubscriptionHint) -> Tracking {
        Tracking {
            provider: h.source.clone(),
            marker: h.marker.clone().unwrap(),
            tier: h.plan.clone(),
        }
    }
    fn plan() -> Plan {
        serde_json::from_value(serde_json::json!({
            "id":"", "label":"Codex Plus","source":"codex","currency":"cny","annual":true,
            "renewal":"2029-01-12","remind":true,"cents":19999
        }))
        .unwrap()
    }
    fn linked() -> Book {
        let mut p = plan();
        p.tracking = Some(request(&plus()));
        Book::default().with_imports(vec![p], &[plus()]).unwrap()
    }

    #[test]
    fn opencode_import_keeps_user_tiers_when_the_provider_only_reports_go() {
        let account = |owner: &str| {
            let mut h = hint(owner, "Go", 1, 10);
            h.source = "opencodego".into();
            h.until = None;
            h
        };
        let a = account("a");
        let b = account("b");
        let draft = |h: &SubscriptionHint, label: &str, cents: u64, annual: bool| {
            let mut p = plan();
            p.source = "opencode".into();
            p.currency = "usd".into();
            p.label = label.into();
            p.cents = cents;
            p.annual = annual;
            p.tracking = Some(request(h));
            p
        };
        let rows = vec![
            draft(&a, "OpenCode Go Plus · Alpha", 43200, true),
            draft(&b, "OpenCode Go Teams · Beta", 2000, false),
        ];
        let book = Book::default().with_imports(rows, &[b, a]).unwrap();
        let mut loaded: Book = serde_json::from_slice(&serde_json::to_vec(&book).unwrap()).unwrap();
        for owner in ["b", "a"] {
            let mut later = account(owner);
            later.observed += 1;
            assert!(!loaded.observe(&later));
        }
        let plans = loaded.public_plans();
        assert_eq!(plans[0].label, "OpenCode Go Plus · Alpha");
        assert_eq!(plans[1].label, "OpenCode Go Teams · Beta");
        assert!(plans[0].annual && !plans[1].annual);
        assert_eq!((plans[0].cents, plans[1].cents), (43200, 2000));
        for (p, owner) in plans.iter().zip(["a", "b"]) {
            let link = p.tracking.as_ref().unwrap();
            assert_eq!(link.marker, marker(owner));
            assert_eq!(link.tier, "Go");
            assert!(!p.review_price && !p.review_date && !p.remind);
        }
    }

    #[test]
    fn mixed_imports_update_only_the_matching_account_without_a_log_source() {
        let make = |provider: &str, account: &str, tier: &str, month, observed| {
            let mut item = hint(account, tier, month, observed);
            item.source = provider.into();
            if provider == "claude" {
                item.until = None;
            }
            item
        };
        let claude = make("claude", "c", "Pro", 1, 10);
        let cursor = make("cursor", "u", "pro", 1, 10);
        let mut a = plan();
        a.tracking = Some(request(&claude));
        a.source = "claude".into();
        a.label = "Claude Pro".into();
        let mut b = plan();
        b.tracking = Some(request(&cursor));
        b.source.clear();
        b.label = "Cursor Pro".into();
        let mut book = Book::default()
            .with_imports(vec![a, b], &[cursor, claude])
            .unwrap();
        assert!(!book.observe(&make("cursor", "c", "ultra", 3, 20)));
        assert!(!book.observe(&make("cursor", "other", "ultra", 3, 20)));
        assert!(book.observe(&make("claude", "c", "Max 5x", 1, 20)));
        assert_eq!(book.plans[0].label, "Claude Max 5x");
        assert!(book.plans[0].review_price && !book.plans[0].review_date);
        assert_eq!(book.plans[0].renewal.to_string(), "2029-01-12");
        assert!(book.plans[1].history.is_empty());
        assert!(book.observe(&make("cursor", "u", "pro", 2, 20)));
        assert_eq!(book.plans[1].renewal.to_string(), "2029-02-12");
        assert!(!book.plans[1].review_price);
        assert!(book.observe(&make("cursor", "u", "ultra", 3, 30)));
        assert_eq!(book.plans[1].label, "Cursor Ultra");
        assert_eq!(book.plans[1].renewal.to_string(), "2029-03-12");
        assert_eq!(
            book.public_plans()[1].tracking.as_ref().unwrap().provider,
            "cursor"
        );
    }

    #[test]
    fn existing_codex_bindings_continue_after_migration() {
        let mut json = serde_json::to_value(linked()).unwrap();
        for link in json["links"].as_object_mut().unwrap().values_mut() {
            link.as_object_mut().unwrap().remove("provider");
        }
        let mut book: Book = serde_json::from_value(json).unwrap();
        assert!(book.observe(&hint("private-local-scope", "pro", 2, 20)));
        assert_eq!(
            book.public_plans()[0].tracking.as_ref().unwrap().provider,
            "codex"
        );
    }

    #[test]
    fn renew_once_after_restart_without_credential_or_scope_in_ipc() {
        let b = linked();
        let json = serde_json::to_string(&b).unwrap();
        assert!(!json.contains(&marker("private-local-scope")));
        let mut b: Book = serde_json::from_str(&json).unwrap();
        assert!(!serde_json::to_string(&b.public_plans())
            .unwrap()
            .contains("private-local-scope"));
        let old = b.public_plans()[0].clone();
        assert!(!b.observe(&plus()));
        assert!(!b.observe(&hint("other", "pro", 2, 20)));
        b.plans[0].remind = true;
        assert_eq!(b.due(old.renewal).len(), 1);
        let next = hint("private-local-scope", "plus", 2, 20);
        assert!(b.observe(&next));
        assert!(!b.observe(&next));
        assert!(!b.observe(&plus()));
        assert!(b.upsert(old).is_err());
        let p = &b.plans[0];
        assert_eq!(p.renewal.to_string(), "2029-02-12");
        assert!(p.remind && p.annual && !p.review_price && p.cents == 19999);
        assert_eq!(p.history.len(), 1);
        assert!(matches!(p.history[0].action, Action::Sync));
        let date = p.renewal;
        assert_eq!(b.due(date), vec![date]);
        assert!(b.due(date).is_empty());
    }

    #[test]
    fn upgrade_preserves_price_and_custom_names_and_ignores_stale_tiers() {
        let mut b = linked();
        let mut pro = hint("private-local-scope", "pro", 2, 20);
        pro.until = None;
        assert!(b.observe(&pro));
        assert_eq!(b.plans[0].label, "Codex Pro");
        assert_eq!(b.plans[0].renewal.to_string(), "2029-01-12");
        b.plans[0].remind = true;
        assert!(b.plans[0].review_date && b.due(b.plans[0].renewal).is_empty());
        assert!(!b.observe(&plus()));
        let mut edited = b.public_plans()[0].clone();
        assert!(edited.review_price && edited.cents == 19999 && edited.annual);
        edited.label = "Work".into();
        edited.cents = 100;
        b.upsert(edited).unwrap();
        assert!(!b.plans[0].review_price);
        assert!(b.observe(&hint("private-local-scope", "pro", 2, 25)));
        assert!(!b.plans[0].review_price && !b.plans[0].review_date);
        assert!(b.observe(&hint("private-local-scope", "plus", 3, 30)));
        assert_eq!(b.plans[0].label, "Work");
        assert!(b.plans[0].review_price && b.plans[0].cents == 100);
        assert_eq!(b.public_plans()[0].tracking.as_ref().unwrap().tier, "Plus");
    }

    #[test]
    fn codex_pro_variants_detect_changes_when_linking_saved_plans() {
        for tier in ["prolite", "promax"] {
            let mut p = plan();
            p.label = format!("Codex {tier}");
            let mut b = Book::default();
            b.upsert(p).unwrap();
            let id = b.plans[0].id.clone();
            let live = hint("local", "pro", 3, 30);
            b.bind(&id, &request(&live), &[live], false).unwrap();
            assert!(b.plans[0].review_price);
            assert_eq!(b.plans[0].label, "Codex Pro");
        }
    }

    #[test]
    fn legacy_requires_explicit_link_and_inactive_or_unlinked_plans_stay_put() {
        let mut b = Book::default();
        b.upsert(plan()).unwrap();
        let id = b.plans[0].id.clone();
        let newer = hint("private-local-scope", "pro", 3, 30);
        assert!(!b.observe(&newer));
        assert!(b
            .bind(&id, &request(&plus()), std::slice::from_ref(&newer), false)
            .is_err());
        b.bind(&id, &request(&newer), std::slice::from_ref(&newer), false)
            .unwrap();
        assert_eq!(b.plans[0].label, "Codex Pro");
        assert!(b.plans[0].review_price);
        for status in [Status::Paused, Status::Cancelled] {
            b.plans[0].status = status;
            assert!(!b.observe(&hint("private-local-scope", "plus", 4, 40)));
        }
        b.plans[0].status = Status::Active;
        b.links.remove(&id);
        assert!(!b.observe(&hint("private-local-scope", "plus", 4, 40)));
        assert_eq!(b.plans[0].renewal.to_string(), "2029-03-12");
    }

    #[test]
    fn switched_login_duplicate_links_and_manual_date_protection() {
        let mut p = plan();
        p.tracking = Some(request(&plus()));
        p.renewal = "2029-01-01".parse().unwrap();
        let other = hint("other", "plus", 1, 10);
        assert!(Book::default()
            .with_imports(vec![p.clone()], &[other])
            .is_err());
        let mut b = Book::default()
            .with_imports(vec![p.clone()], &[plus()])
            .unwrap();
        assert!(!b.observe(&plus()));
        assert_eq!(b.plans[0].renewal, p.renewal);
        p.label = "Duplicate".into();
        assert!(b.with_imports(vec![p], &[plus()]).is_err());
    }
}
