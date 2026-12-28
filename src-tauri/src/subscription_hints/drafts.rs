//! Unconfirmed payments belong to this device only. No account names, receipt
//! text, confirmation flags or durable identifiers cross the draft IPC boundary.
use super::{marker, scope, SubscriptionHint};
use chrono::{Datelike, NaiveDate};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Draft {
    amount: String,
    currency: String,
    annual: bool,
    price: String,
    date: String,
    renewal: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    go_tier: Option<String>,
}

impl Draft {
    fn valid(&self) -> bool {
        let (whole, fraction) = self.amount.split_once('.').unwrap_or((&self.amount, ""));
        // Keep partial decimal input (including a trailing point) but never free text.
        whole.len() <= 9
            && fraction.len() <= 2
            && whole
                .bytes()
                .chain(fraction.bytes())
                .all(|b| b.is_ascii_digit())
            && matches!(self.currency.as_str(), "usd" | "cny")
            && matches!(self.price.as_str(), "manual" | "receipt" | "list")
            && matches!(self.date.as_str(), "manual" | "receipt" | "detected")
            && (self.renewal.is_empty()
                || (self.renewal.len() == 10
                    && self.renewal.parse::<NaiveDate>().is_ok_and(|d| {
                        (2000..=2200).contains(&d.year()) && d.to_string() == self.renewal
                    })))
            && matches!(
                self.go_tier.as_deref(),
                None | Some("Go" | "Go Plus" | "Go Teams")
            )
    }
}

#[derive(Serialize)]
pub struct Preview {
    #[serde(flatten)]
    pub(super) hint: SubscriptionHint,
    #[serde(skip_serializing_if = "Option::is_none")]
    draft_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    draft: Option<Draft>,
    draft_error: bool,
}

type FileData = HashMap<String, Draft>;

fn path() -> Result<PathBuf, String> {
    Ok(crate::pricing::config_dir()?.join("subscription-drafts.json"))
}

fn read(file: &Path) -> Result<FileData, String> {
    match std::fs::read(file) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(FileData::new()),
        Ok(bytes) => {
            serde_json::from_slice(&bytes).map_err(|_| "invalid subscription drafts".into())
        }
        Err(_) => Err("cannot read subscription drafts".into()),
    }
}

// Handles work only for previews issued by this process. The on-disk key is
// derived locally from the verified account and exact product, never its alias.
#[derive(Default)]
struct Store {
    slots: HashMap<String, String>,
}

impl Store {
    fn preview(&mut self, hint: SubscriptionHint, data: Option<&FileData>) -> Preview {
        let key = hint
            .scope
            .as_deref()
            .filter(|_| hint.marker.is_some())
            .map(|owner| scope(&hint.source, &["draft/v1", owner, &hint.plan]));
        let draft = key
            .as_ref()
            .and_then(|k| data?.get(k))
            .filter(|d| d.valid())
            .cloned();
        let draft_id = key.map(|k| {
            let id = marker(&k);
            self.slots.insert(id.clone(), k);
            id
        });
        let draft_error = draft_id.is_some() && data.is_none();
        Preview {
            hint,
            draft_id,
            draft,
            draft_error,
        }
    }

    fn update(&self, file: &Path, id: &str, draft: Option<Draft>) -> Result<(), String> {
        let key = self.slots.get(id).ok_or("unknown draft")?;
        let mut data = read(file)?;
        match draft {
            Some(d) if d.valid() => {
                data.insert(key.clone(), d);
            }
            Some(_) => return Err("invalid draft".into()),
            None if data.remove(key).is_none() => return Ok(()),
            None => {}
        }
        std::fs::create_dir_all(file.parent().ok_or("missing draft directory")?)
            .map_err(|_| "cannot create draft directory")?;
        crate::provider_credentials::atomic_write(
            file,
            &serde_json::to_string(&data).map_err(|_| "invalid drafts")?,
        )
    }
}

fn store() -> &'static Mutex<Store> {
    static STORE: OnceLock<Mutex<Store>> = OnceLock::new();
    STORE.get_or_init(Default::default)
}

pub(super) fn previews(hints: Vec<SubscriptionHint>) -> Vec<Preview> {
    let mut state = store().lock().unwrap_or_else(|e| e.into_inner());
    let data = path().and_then(|p| read(&p)).ok();
    hints
        .into_iter()
        .map(|h| state.preview(h, data.as_ref()))
        .collect()
}

#[tauri::command(async)]
pub fn set_subscription_draft(id: String, draft: Option<Draft>) -> Result<(), String> {
    store()
        .lock()
        .map_err(|_| "drafts busy")?
        .update(&path()?, &id, draft)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn sample(amount: &str) -> Draft {
        serde_json::from_value(json!({
            "amount":amount, "currency":"usd", "goTier":"Go Plus", "annual":true,
            "price":"manual", "renewal":"2028-02-29", "date":"manual"
        }))
        .unwrap()
    }

    fn hint(owner: &str, plan: &str) -> SubscriptionHint {
        crate::subscription_hints::identified(
            "opencodego",
            &[owner],
            plan,
            None,
            chrono::Utc::now().timestamp_millis(),
        )
        .unwrap()
    }

    #[test]
    fn draft_store_is_private_scoped_and_preserves_unfinished_fields() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("drafts.json");
        let mut store = Store::default();
        let a = hint("account-A", "Go");
        let b = hint("account-B", "Go");
        let id = store
            .preview(a.clone(), Some(&read(&file).unwrap()))
            .draft_id
            .unwrap();
        let other = store
            .preview(b.clone(), Some(&read(&file).unwrap()))
            .draft_id
            .unwrap();
        assert!(store.update(&file, "unknown", Some(sample("5"))).is_err());
        store.update(&file, &id, Some(sample("8."))).unwrap();
        store.update(&file, &other, Some(sample("42"))).unwrap();
        let raw = std::fs::read_to_string(&file).unwrap();
        assert!(
            !raw.contains(&id)
                && !raw.contains("account-A")
                && !raw.contains(a.scope.as_ref().unwrap())
        );
        let data = read(&file).unwrap();
        let mut restart = Store::default();
        let restored = restart.preview(a.clone(), Some(&data));
        assert_eq!(restored.draft.as_ref().unwrap().amount, "8.");
        let ipc = serde_json::to_string(&restored).unwrap();
        assert!(!ipc.contains(a.scope.as_ref().unwrap()) && data.keys().all(|k| !ipc.contains(k)));
        assert!(restart
            .preview(hint("account-A", "Go Plus"), Some(&data))
            .draft
            .is_none());
        let mut unverified = a.clone();
        unverified.marker = None;
        assert!(restart.preview(unverified, Some(&data)).draft_id.is_none());
        restart.update(&file, &id, None).unwrap();
        let remaining = read(&file).unwrap();
        assert!(restart.preview(a, Some(&remaining)).draft.is_none());
        assert_eq!(
            restart.preview(b, Some(&remaining)).draft.unwrap().amount,
            "42"
        );
        std::fs::write(&file, "broken").unwrap();
        assert!(store.update(&file, &id, Some(sample("50"))).is_err());
        assert_eq!(std::fs::read_to_string(file).unwrap(), "broken");
    }

    #[test]
    fn draft_rejects_free_text_and_unexpected_fields() {
        for amount in ["invoice text", "1234567890", "1.123", "1..", "$12", "1e3"] {
            assert!(!sample(amount).valid());
        }
        let mut draft = sample("");
        assert!(draft.valid());
        draft.renewal = "2027-02-29".into();
        assert!(!draft.valid());
        draft.renewal.clear();
        draft.go_tier = Some("arbitrary".into());
        assert!(!draft.valid());
        let mut value = serde_json::to_value(sample("8")).unwrap();
        value["receipt"] = json!("must not persist");
        assert!(serde_json::from_value::<Draft>(value).is_err());
    }

    // Opt-in, read-only live check. The child gets a new process salt and
    // reads only a temporary draft file. No changes to the user's book.
    #[test]
    #[ignore = "requires two local OpenCode Go accounts and official usage requests"]
    fn live_go_drafts_across_processes() {
        let source = "opencodego";
        let mut accounts = crate::provider_credentials::load_query_snapshots(source)
            .ok()
            .unwrap();
        assert_eq!(accounts.len(), 2);
        accounts.sort_by(|a, b| a.auth_period.cmp(&b.auth_period));
        let entries = crate::opencodego::fetch_quota_entries(&accounts, &mut None);
        let series: Vec<_> = accounts
            .iter()
            .map(|a| format!("opencodego:{}", a.auth_period.as_ref().unwrap()))
            .collect();
        for a in &accounts {
            let e = entries.iter().find(|e| e.credential_id == a.id).unwrap();
            assert!(e.status == "ok", "official usage lookup failed");
            super::super::observe_provider(source, a.auth_period.as_ref().unwrap(), e);
            let w = e.windows.iter().find(|w| w.key == "monthly").unwrap();
            assert!(w.used_percent.is_some() && w.resets_at.is_some());
            println!(
                "GO_WINDOW {}",
                json!({"ts":e.updated_at,"resetAt":w.resets_at,"plan":"Go"})
            );
        }
        let mut hints = super::super::sources::collect(&[source.into()], Some(&series));
        hints.sort_by_key(|h| h.row);
        assert_eq!(hints.len(), 2);
        assert!(hints
            .iter()
            .enumerate()
            .all(|(i, h)| h.plan == "Go" && h.row == Some(i) && h.until.is_none()));
        const RESTART: &str = "AGENTHUD_TEST_RESTORE_FILE";
        let mut store = Store::default();
        let amounts = ["12.34", "8."];
        if let Some(file) = std::env::var_os(RESTART) {
            let data = read(Path::new(&file)).unwrap();
            for (i, h) in hints.into_iter().enumerate().rev() {
                assert_eq!(
                    store.preview(h, Some(&data)).draft.unwrap().amount,
                    amounts[i]
                );
            }
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("drafts.json");
        for (i, h) in hints.iter().enumerate() {
            let id = store
                .preview(h.clone(), Some(&read(&file).unwrap()))
                .draft_id
                .unwrap();
            store.update(&file, &id, Some(sample(amounts[i]))).unwrap();
        }
        let child = std::process::Command::new(std::env::current_exe().unwrap())
            .args([
                "--ignored",
                "--exact",
                "subscription_hints::drafts::tests::live_go_drafts_across_processes",
            ])
            .env(RESTART, &file)
            .output()
            .unwrap();
        assert!(
            child.status.success() && String::from_utf8_lossy(&child.stdout).contains("1 passed")
        );
        for h in hints {
            let id = store
                .preview(h, Some(&read(&file).unwrap()))
                .draft_id
                .unwrap();
            store.update(&file, &id, None).unwrap();
        }
        assert!(read(&file).unwrap().is_empty());
    }
}
