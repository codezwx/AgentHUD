//! User-confirmed local plans. Renewal dates never advance on their own.
use chrono::{Datelike, Local, Months, NaiveDate};
use serde::{Deserialize, Serialize};
use std::sync::{Mutex, OnceLock};

#[derive(Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum Status {
    #[default]
    Active,
    Paused,
    Cancelled,
}

#[derive(Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Action {
    Renew,
    Pause,
    Cancel,
    Resume,
    Edit,
}

#[derive(Clone, Serialize, Deserialize)]
struct Change {
    action: Action,
    date: NaiveDate,
    renewal: NaiveDate,
    label: String,
    currency: String,
    cents: u64,
    annual: bool,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Plan {
    id: String,
    label: String,
    source: String,
    currency: String,
    cents: u64,
    annual: bool,
    renewal: NaiveDate,
    remind: bool,
    #[serde(default)]
    status: Status,
    #[serde(default)]
    history: Vec<Change>,
    #[serde(default)]
    anchor: Option<u32>,
}

impl Plan {
    fn record(&mut self, action: Action) {
        self.history.push(Change {
            action,
            date: Local::now().date_naive(),
            renewal: self.renewal,
            label: self.label.clone(),
            currency: self.currency.clone(),
            cents: self.cents,
            annual: self.annual,
        });
    }

    fn valid(&self) -> bool {
        !self.label.trim().is_empty()
            && self.label.chars().count() <= 48
            && !self.label.contains(char::is_control)
            && (self.source.is_empty()
                || crate::request_logs::SOURCES.contains(&self.source.as_str()))
            && matches!(self.currency.as_str(), "usd" | "cny")
            && self.cents <= 99_999_999_999
            && (2000..=2200).contains(&chrono::Datelike::year(&self.renewal))
    }
}

#[derive(Default, Clone, Serialize, Deserialize)]
struct Book {
    plans: Vec<Plan>,
    sent: std::collections::HashMap<String, NaiveDate>,
    english: bool,
}

impl Book {
    fn upsert(&mut self, mut plan: Plan) -> Result<(), String> {
        plan.label = plan.label.trim().to_owned();
        if !plan.valid() {
            return Err("invalid plan".into());
        }
        if plan.id.is_empty() {
            if self.plans.len() >= 128 {
                return Err("plan limit".into());
            }
            plan.id = uuid::Uuid::new_v4().to_string();
            plan.status = Status::Active;
            plan.history.clear();
            plan.anchor = None;
            self.plans.push(plan);
        } else {
            let previous = self
                .plans
                .iter_mut()
                .find(|p| p.id == plan.id)
                .ok_or("unknown plan")?;
            plan.status = previous.status;
            if plan.renewal != previous.renewal || plan.annual != previous.annual {
                plan.anchor = None;
            } else {
                plan.anchor = previous.anchor;
            }
            previous.record(Action::Edit);
            plan.history = std::mem::take(&mut previous.history);
            *previous = plan;
        }
        Ok(())
    }

    // Check the entire selection against the latest book before a single atomic write.
    fn with_imports(&self, plans: Vec<Plan>) -> Result<Self, String> {
        if plans.is_empty() || plans.len() > 128 {
            return Err("invalid import".into());
        }
        let mut next = self.clone();
        for mut plan in plans {
            let label = plan.label.trim().to_lowercase();
            if !plan.id.is_empty()
                || next
                    .plans
                    .iter()
                    .any(|p| p.label.trim().to_lowercase() == label)
            {
                return Err("duplicate plan".into());
            }
            plan.remind = false;
            next.upsert(plan)?;
        }
        Ok(next)
    }

    fn apply(&mut self, id: &str, action: Action, expected: NaiveDate) -> Result<(), String> {
        let p = self
            .plans
            .iter_mut()
            .find(|p| p.id == id)
            .ok_or("unknown plan")?;
        if expected != p.renewal {
            return Err("stale plan".into());
        }
        match (p.status, action) {
            (Status::Active, Action::Renew) => {
                let anchor = p.anchor.unwrap_or(p.renewal.day());
                let next = p
                    .renewal
                    .checked_add_months(Months::new(if p.annual { 12 } else { 1 }))
                    .filter(|d| d.year() <= 2200)
                    .ok_or("date out of range")?;
                p.record(action);
                p.anchor = Some(anchor);
                // Restore the original billing day after a shorter month.
                p.renewal = next.with_day(anchor).unwrap_or(next);
            }
            (Status::Active, Action::Pause) => p.status = Status::Paused,
            (Status::Active | Status::Paused, Action::Cancel) => p.status = Status::Cancelled,
            (Status::Paused | Status::Cancelled, Action::Resume) => p.status = Status::Active,
            _ => return Err("invalid subscription transition".into()),
        }
        if !matches!(action, Action::Renew) {
            p.record(action);
        }
        Ok(())
    }

    fn due(&mut self, today: NaiveDate) -> Vec<NaiveDate> {
        let mut dates = Vec::new();
        for plan in &self.plans {
            if plan.status == Status::Active
                && plan.remind
                && (0..=3).contains(&(plan.renewal - today).num_days())
                && self.sent.get(&plan.id) != Some(&plan.renewal)
            {
                self.sent.insert(plan.id.clone(), plan.renewal);
                dates.push(plan.renewal);
            }
        }
        dates.sort_unstable();
        dates
    }

    fn read() -> Result<Self, String> {
        let file = crate::pricing::config_dir()?.join("subscriptions.json");
        let book: Self = match std::fs::read(file) {
            Ok(bytes) => serde_json::from_slice(&bytes).map_err(|e| e.to_string())?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Self::default(),
            Err(e) => return Err(e.to_string()),
        };
        if book.plans.iter().any(|p| !p.valid() || p.id.is_empty()) {
            return Err("invalid subscription file".into());
        }
        Ok(book)
    }

    fn save(&self) -> Result<(), String> {
        let dir = crate::pricing::config_dir()?;
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        crate::provider_credentials::atomic_write(
            &dir.join("subscriptions.json"),
            &serde_json::to_string(self).map_err(|e| e.to_string())?,
        )
    }
}

fn access<T>(f: impl FnOnce(&mut Book) -> Result<T, String>) -> Result<T, String> {
    static STORE: OnceLock<Mutex<Option<Book>>> = OnceLock::new();
    let mut state = STORE
        .get_or_init(Default::default)
        .lock()
        .map_err(|_| "subscriptions busy")?;
    if state.is_none() {
        *state = Some(Book::read()?);
    }
    f(state.as_mut().unwrap())
}

#[tauri::command]
pub fn local_subscriptions() -> Result<Vec<Plan>, String> {
    access(|book| Ok(book.plans.clone()))
}

#[tauri::command]
pub fn import_subscriptions(plans: Vec<Plan>, english: bool) -> Result<Vec<Plan>, String> {
    access(|book| {
        let mut next = book.with_imports(plans)?;
        next.english = english;
        next.save()?;
        *book = next;
        Ok(book.plans.clone())
    })
}

#[tauri::command]
pub fn edit_subscription(
    plan: Option<Plan>,
    remove: Option<String>,
    english: bool,
) -> Result<Vec<Plan>, String> {
    access(|book| {
        let mut next = book.clone();
        match (plan, remove) {
            (Some(value), None) => next.upsert(value)?,
            (None, Some(id)) => {
                next.plans.retain(|p| p.id != id);
                next.sent.remove(&id);
            }
            _ => return Err("invalid edit".into()),
        }
        next.english = english;
        next.save()?;
        *book = next;
        Ok(book.plans.clone())
    })
}

#[tauri::command]
pub fn subscription_action(
    id: String,
    action: Action,
    expected: NaiveDate,
    english: bool,
) -> Result<Vec<Plan>, String> {
    access(|book| {
        let mut next = book.clone();
        next.apply(&id, action, expected)?;
        next.english = english;
        next.save()?;
        *book = next;
        Ok(book.plans.clone())
    })
}

pub fn tick() {
    let result = access(|book| {
        let today = Local::now().date_naive();
        if !book.plans.iter().any(|p| p.remind) {
            return Ok(None);
        }
        let previous = book.sent.clone();
        let dates = book.due(today);
        if dates.is_empty() {
            return Ok(None);
        }
        if let Err(e) = book.save() {
            book.sent = previous;
            return Err(e);
        }
        Ok(Some((book.english, dates.len(), dates[0])))
    });
    if let Ok(Some((english, count, date))) = result {
        // Lock screen notifications omit user labels, accounts and amounts.
        let body = if english {
            format!("Upcoming renewals · {count} · Earliest {date}. See Quota for details.")
        } else {
            format!("{count} 项订阅即将续费，最近日期 {date}。请在额度页核对。")
        };
        crate::notify("AgentHUD".into(), body);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn plan() -> Plan {
        Plan {
            id: String::new(),
            label: " Example ".into(),
            source: "codex".into(),
            currency: "usd".into(),
            cents: 2000,
            annual: false,
            renewal: "2028-02-29".parse().unwrap(),
            remind: true,
            status: Status::Active,
            history: Vec::new(),
            anchor: None,
        }
    }
    #[test]
    fn import_is_atomic_and_never_replaces_or_enables_reminders() {
        let book = Book::default();
        let mut other = plan();
        other.label = "example".into();
        assert!(book.with_imports(vec![plan(), other.clone()]).is_err());
        other.label = "Second".into();
        other.currency = "bad".into();
        assert!(book.with_imports(vec![plan(), other.clone()]).is_err());
        assert!(book.plans.is_empty());
        other.currency = "cny".into();
        let saved = book.with_imports(vec![plan(), other]).unwrap();
        assert_eq!(saved.plans.len(), 2);
        assert!(saved.plans.iter().all(|p| !p.remind && !p.id.is_empty()));
        assert!(saved.with_imports(vec![plan()]).is_err());
        assert!(saved.with_imports(vec![saved.plans[1].clone()]).is_err());
    }

    #[test]
    fn lifecycle_legacy_dates_history_and_reminders() {
        let mut legacy = serde_json::to_value(plan()).unwrap();
        for key in ["status", "history", "anchor"] {
            legacy.as_object_mut().unwrap().remove(key);
        }
        let mut p: Plan = serde_json::from_value(legacy).unwrap();
        p.renewal = "2028-01-31".parse().unwrap();
        let mut b = Book::default();
        b.upsert(p).unwrap();
        let id = b.plans[0].id.clone();
        let apply = |b: &mut Book, a| b.apply(&id, a, b.plans[0].renewal).unwrap();
        apply(&mut b, Action::Renew);
        assert_eq!(b.plans[0].renewal.to_string(), "2028-02-29");
        assert!(b
            .apply(&id, Action::Renew, "2028-01-31".parse().unwrap())
            .is_err());
        apply(&mut b, Action::Renew);
        let date = b.plans[0].renewal;
        assert_eq!(date.to_string(), "2028-03-31");
        apply(&mut b, Action::Pause);
        assert!(b.due(date).is_empty());
        assert!(b.apply(&id, Action::Renew, date).is_err());
        apply(&mut b, Action::Cancel);
        let mut b: Book = serde_json::from_slice(&serde_json::to_vec(&b).unwrap()).unwrap();
        assert!(b.due(date).is_empty());
        apply(&mut b, Action::Resume);
        assert_eq!(b.due(date), vec![date]);
        let mut edit = b.plans[0].clone();
        edit.cents = 100;
        edit.history.clear();
        b.upsert(edit).unwrap();
        assert_eq!(b.plans[0].history.len(), 6);
        assert_eq!(b.plans[0].history[5].cents, 2000);
        assert_eq!(b.plans[0].history[0].renewal.to_string(), "2028-01-31");
    }

    #[test]
    fn calendar_and_dedup_survive_restart_and_edits() {
        let mut book = Book::default();
        book.upsert(plan()).unwrap();
        assert_eq!(book.plans[0].label, "Example");
        assert!(book.due("2028-02-25".parse().unwrap()).is_empty());
        assert_eq!(book.due("2028-02-26".parse().unwrap()).len(), 1);
        let mut book: Book = serde_json::from_slice(&serde_json::to_vec(&book).unwrap()).unwrap();
        let mut p = book.plans[0].clone();
        p.cents = 0;
        book.upsert(p.clone()).unwrap();
        assert!(book.due(p.renewal).is_empty());
        p.renewal = "2028-03-01".parse().unwrap();
        book.upsert(p.clone()).unwrap();
        assert_eq!(book.due(p.renewal), vec![p.renewal]);
    }
    #[test]
    fn validates_before_mutation_and_skips_disabled_or_past() {
        let mut book = Book::default();
        let mut p = plan();
        p.remind = false;
        book.upsert(p.clone()).unwrap();
        assert!(book.due(p.renewal).is_empty());
        book.upsert(plan()).unwrap();
        assert!(book.due("2028-03-01".parse().unwrap()).is_empty());
        p.source = "bad".into();
        assert!(book.upsert(p).is_err());
        assert_eq!(book.plans.len(), 2);
    }
}
