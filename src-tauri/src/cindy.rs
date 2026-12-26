//! Cindy Desktop history discovery only. Never use these locations for credentials.
use std::path::{Path, PathBuf};

fn children(parent: &Path, prefix: &str) -> Vec<PathBuf> {
    let mut dirs: Vec<_> = std::fs::read_dir(parent)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| {
            e.file_name().to_string_lossy().starts_with(prefix)
                && e.file_type().is_ok_and(|kind| kind.is_dir())
        })
        .map(|e| e.path())
        .collect();
    dirs.sort();
    dirs
}

fn profiles() -> Vec<PathBuf> {
    let Some(base) = dirs::config_dir() else {
        return vec![];
    };
    ["Cindy", "CindyGlobal"]
        .map(|name| base.join(name))
        .into_iter()
        .filter(|dir| dir.is_dir())
        .collect()
}

fn history_roots(
    primary: PathBuf,
    home: &Path,
    profiles: &[PathBuf],
    agent: &str,
    logs: &str,
) -> Vec<PathBuf> {
    let mut roots = vec![primary.clone()];
    // Explicit nonstandard homes are isolated (including portable/test setups).
    if primary == home.join(format!(".{agent}")).join(logs) {
        for profile in profiles {
            roots.push(profile.join(format!("{agent}-home")).join(logs));
            if agent == "codex" {
                for owner in children(&profile.join("codex-accounts"), "") {
                    roots.extend(children(&owner, "").into_iter().map(|p| p.join(logs)));
                }
            }
        }
        roots.extend(
            children(home, &format!(".{agent}-cindy-"))
                .into_iter()
                .map(|p| p.join(logs)),
        );
    }
    let mut seen = std::collections::HashSet::new();
    roots.retain(|p| p.is_dir() && seen.insert(p.canonicalize().unwrap_or_else(|_| p.clone())));
    roots
}

pub(crate) fn roots(primary: PathBuf, agent: &str, logs: &str) -> Vec<PathBuf> {
    let Some(home) = dirs::home_dir() else {
        return primary.is_dir().then_some(primary).into_iter().collect();
    };
    history_roots(primary, &home, &profiles(), agent, logs)
}

pub(crate) fn pi_roots() -> Vec<PathBuf> {
    profiles()
        .into_iter()
        .map(|p| p.join("pi-agent-home/sessions"))
        .filter(|p| p.is_dir())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cindy_discovers_isolated_histories_without_expanding_custom_homes() {
        let tmp = tempfile::tempdir().unwrap();
        let home = tmp.path();
        let profiles = [home.join("Cindy"), home.join("CindyGlobal")];
        for name in [
            ".claude/projects",
            ".claude-cindy-owner-1/projects",
            "CindyGlobal/claude-home/projects",
            "Cindy/codex-accounts/owner/account/sessions",
            ".codex-cindy-owner-1/sessions",
            ".claude-unrelated/projects",
        ] {
            std::fs::create_dir_all(home.join(name)).unwrap();
        }
        let claude = history_roots(
            home.join(".claude/projects"),
            home,
            &profiles,
            "claude",
            "projects",
        );
        assert_eq!(claude.len(), 3);
        assert_eq!(claude[0], home.join(".claude/projects"));
        assert_eq!(
            history_roots(
                home.join(".codex/sessions"),
                home,
                &profiles,
                "codex",
                "sessions"
            )
            .len(),
            2
        );
        assert_eq!(
            history_roots(claude[1].clone(), home, &profiles, "claude", "projects"),
            vec![claude[1].clone()]
        );
    }
}
