//! Temporary desktop visibility. All window operations run on the main thread.
//! Do not persist the hidden set or change any component's enabled flag.
use crate::{hud_bar, island, panel, pet, session_hud, speed_hud};
use std::collections::BTreeSet;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

#[derive(Default)]
struct Session {
    keep_island: bool,
    restore: BTreeSet<String>,
}

impl Session {
    fn manages(&self, label: &str) -> bool {
        match label {
            island::ISLAND_WINDOW_LABEL => !self.keep_island,
            pet::PET_WINDOW_LABEL
            | session_hud::SESSION_HUD_WINDOW_LABEL
            | speed_hud::SPEED_HUD_WINDOW_LABEL
            | hud_bar::HUD_BAR_WINDOW_LABEL => true,
            _ => label
                .strip_prefix(island::screenshot::PIN_WINDOW_PREFIX)
                .is_some_and(|suffix| {
                    !suffix.is_empty() && suffix.bytes().all(|b| b.is_ascii_digit())
                }),
        }
    }

    fn remember(&mut self, label: &str) -> bool {
        if !self.manages(label) {
            return false;
        }
        self.restore.insert(label.to_owned());
        true
    }
}

static MODE: Mutex<Option<Session>> = Mutex::new(None);

pub(crate) fn parse_shortcut(key: &str) -> Result<tauri_plugin_global_shortcut::Shortcut, String> {
    let binding = key
        .parse::<tauri_plugin_global_shortcut::Shortcut>()
        .map_err(|_| "清爽模式快捷键格式有误".to_string())?;
    if binding.mods.is_empty() {
        return Err("清爽模式快捷键需要包含修饰键".into());
    }
    Ok(binding)
}

pub(crate) fn active() -> bool {
    MODE.lock().unwrap_or_else(|e| e.into_inner()).is_some()
}

// A window explicitly re-enabled during clean mode joins the restore set.
// No lock is held over native calls, which can deliver window events synchronously.
pub(crate) fn defer(label: &str) -> bool {
    MODE.lock()
        .unwrap_or_else(|e| e.into_inner())
        .as_mut()
        .is_some_and(|m| m.remember(label))
}

pub(crate) fn show(win: &WebviewWindow) -> tauri::Result<()> {
    if defer(win.label()) {
        return Ok(());
    }
    win.show()
}

fn still_enabled(label: &str) -> bool {
    match label {
        island::ISLAND_WINDOW_LABEL => {
            island::load_config().enabled && !island::fullscreen_hidden()
        }
        session_hud::SESSION_HUD_WINDOW_LABEL => session_hud::load_session_hud_config().enabled,
        pet::PET_WINDOW_LABEL => pet::load_pet_config().enabled,
        speed_hud::SPEED_HUD_WINDOW_LABEL => speed_hud::load_speed_hud_config().enabled,
        hud_bar::HUD_BAR_WINDOW_LABEL => hud_bar::load_hud_bar_config().enabled,
        _ => true,
    }
}

fn hide(win: &WebviewWindow) -> tauri::Result<()> {
    if win.label() == speed_hud::SPEED_HUD_WINDOW_LABEL {
        return speed_hud::set_hud_visible(win, false).map_err(|e| std::io::Error::other(e).into());
    }
    win.hide()?;
    #[cfg(windows)]
    crate::webview_args::sync_visibility(win);
    Ok(())
}

fn restore(win: &WebviewWindow) -> Result<(), String> {
    if !still_enabled(win.label()) {
        return Ok(());
    }
    if win.label() == speed_hud::SPEED_HUD_WINDOW_LABEL {
        return speed_hud::restore_after_clean(win);
    }
    win.show().map_err(|e| e.to_string())?;
    #[cfg(windows)]
    crate::webview_args::sync_visibility(win);
    Ok(())
}

pub(crate) fn toggle(app: &AppHandle) -> Result<(), String> {
    let previous = MODE.lock().unwrap_or_else(|e| e.into_inner()).take();
    let mut failed = false;
    if let Some(mut session) = previous {
        // A failed native show should be retryable from the tray.
        session.restore.retain(|label| {
            app.get_webview_window(label)
                .is_some_and(|w| restore(&w).is_err())
        });
        if !session.restore.is_empty() {
            failed = true;
            *MODE.lock().unwrap_or_else(|e| e.into_inner()) = Some(session);
        }
    } else {
        let mut session = Session {
            keep_island: crate::shortcut::load_shortcut().keep_island,
            ..Default::default()
        };
        for (label, win) in app.webview_windows() {
            if !session.manages(&label) {
                continue;
            }
            match win.is_visible() {
                Ok(true) => {
                    if hide(&win).is_ok() {
                        session.remember(&label);
                    } else {
                        failed = true;
                    }
                }
                Err(_) => failed = true,
                _ => {}
            }
        }
        *MODE.lock().unwrap_or_else(|e| e.into_inner()) = Some(session);
        // Ephemeral popovers must not reappear with stale content.
        island::popup::hide_on_main(app);
        if let Some(w) = app.get_webview_window(hud_bar::HUD_CARD_WINDOW_LABEL) {
            let _ = w.hide();
        }
        if let Some(w) = app.get_webview_window(panel::PANEL_WINDOW_LABEL) {
            panel::hide(&w);
        }
        let _ = app.emit(island::ISLAND_COLLAPSE_EVENT, ());
    }
    let _ = app.emit("agenthud://clean-desktop", active());
    if failed {
        Err("部分窗口切换失败，请从托盘重试".into())
    } else {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn requires_shortcut_combination() {
        assert!(parse_shortcut("alt+shift+h").is_ok());
        assert!(parse_shortcut("h").is_err());
        assert!(parse_shortcut("alt+").is_err());
    }
    #[test]
    fn restores_only_desktop_surfaces_once() {
        let mut session = Session::default();
        for label in [
            "speed-hud",
            "pet",
            "session-hud",
            "island",
            "hud-bar",
            "shot-pin-123",
        ] {
            assert!(session.remember(label));
            assert!(session.remember(label));
        }
        for label in [
            "main-window",
            "tray-menu",
            "notify-popup",
            "panel",
            "shot-overlay",
            "shot-recorder",
            "shot-pin-",
            "shot-pin-x",
        ] {
            assert!(!session.remember(label));
        }
        assert_eq!(session.restore.len(), 6);
        session.keep_island = true;
        assert!(!session.manages("island"));
        assert!(session.manages("pet"));
    }
    #[test]
    fn old_shortcut_settings_do_not_register_a_new_key() {
        let cfg: crate::shortcut::ShortcutConfig =
            serde_json::from_str(r#"{"enabled":false,"accelerator":"alt+shift+z"}"#).unwrap();
        assert!(cfg.clean_accelerator.is_empty() && !cfg.keep_island);
    }
}
