//! Only Codex currently provides a stable account across token and tier changes.
//! Keep its one-way scope in the local book and use a per-process marker over IPC.
use super::*;
use crate::subscription_hints::marker;

#[derive(Clone, Deserialize, Serialize)]
pub struct Tracking {
    marker: String,
    tier: String,
}

#[derive(Clone, Deserialize, Serialize)]
pub(super) struct Link {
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
    let mut name = raw.trim().to_ascii_lowercase();
    if let Some(first) = name.get_mut(..1) {
        first.make_ascii_uppercase();
    }
    name
}

fn default_tier(label: &str) -> Option<String> {
    let rest = label.strip_prefix("Codex ")?;
    match rest.to_ascii_lowercase().as_str() {
        "plus" | "pro" | "free" | "go" | "team" | "business" | "enterprise" | "pro_100"
        | "pro_200" | "pro_500" => Some(rest.to_owned()),
        _ => None,
    }
}

impl Book {
    pub(super) fn public_plans(&self) -> Vec<Plan> {
        let mut plans = self.plans.clone();
        for p in &mut plans {
            p.tracking = self.links.get(&p.id).map(|link| Tracking {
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
        hint: Option<&SubscriptionHint>,
        importing: bool,
    ) -> Result<(), String> {
        let h = hint
            .filter(|h| {
                h.source == "codex"
                    && h.marker.as_ref() == Some(&request.marker)
                    && h.plan.eq_ignore_ascii_case(&request.tier)
            })
            .ok_or("login changed")?;
        let scope = h.scope.as_ref().ok_or("missing account")?;
        let p = self
            .plans
            .iter()
            .find(|p| p.id == id && p.source == "codex" && p.status == Status::Active)
            .ok_or("invalid plan")?;
        if self.links.contains_key(id) || self.links.values().any(|l| l.scope == *scope) {
            return Err("already linked".into());
        }
        // A manual date entered in the import dialog takes precedence over that same sample.
        let previous = if importing {
            None
        } else {
            default_tier(&p.label)
        };
        self.links.insert(
            id.to_owned(),
            Link {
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
        let Some((id, link)) = self.links.iter_mut().find(|(_, l)| &l.scope == scope) else {
            return false;
        };
        let Some(p) = self
            .plans
            .iter_mut()
            .find(|p| p.id == *id && p.status == Status::Active && p.source == h.source)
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
            if p.label
                .eq_ignore_ascii_case(&format!("Codex {}", link.tier))
            {
                p.label = format!("Codex {}", tier_name(&h.plan));
            }
            // The new tier is known, its paid price is not. Retain the old amount for review.
            p.review_price = true;
            p.review_date = date.is_none();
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
        if !self
            .plans
            .iter()
            .any(|p| p.status == Status::Active && self.links.contains_key(&p.id))
        {
            return Ok(());
        }
        if let Some(hint) = current_codex() {
            let mut next = self.clone();
            if next.observe(&hint) {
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
            source: "codex",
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
        Book::default()
            .with_imports(vec![p], Some(&plus()))
            .unwrap()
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
    fn legacy_requires_explicit_link_and_inactive_or_unlinked_plans_stay_put() {
        let mut b = Book::default();
        b.upsert(plan()).unwrap();
        let id = b.plans[0].id.clone();
        let newer = hint("private-local-scope", "pro", 3, 30);
        assert!(!b.observe(&newer));
        assert!(b.bind(&id, &request(&plus()), Some(&newer), false).is_err());
        b.bind(&id, &request(&newer), Some(&newer), false).unwrap();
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
            .with_imports(vec![p.clone()], Some(&other))
            .is_err());
        let mut b = Book::default()
            .with_imports(vec![p.clone()], Some(&plus()))
            .unwrap();
        assert!(!b.observe(&plus()));
        assert_eq!(b.plans[0].renewal, p.renewal);
        p.label = "Duplicate".into();
        assert!(b.with_imports(vec![p], Some(&plus())).is_err());
    }
}
