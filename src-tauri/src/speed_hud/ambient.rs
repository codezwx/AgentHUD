use tauri::{AppHandle, Manager};

pub(super) fn wallpaper(app: &AppHandle, enabled: bool) -> Result<(), String> {
    let label = "speed-wallpaper";
    if let Some(win) = app.get_webview_window(label) {
        if !enabled {
            win.destroy().map_err(|e| e.to_string())?;
        }
        return Ok(());
    }
    if !enabled {
        return Ok(());
    }
    #[cfg(not(windows))]
    return Err("Desktop wallpaper requires Windows".into());
    #[cfg(windows)]
    {
        use crate::webview_args::MergedRendererBuilder;
        let mon = app
            .primary_monitor()
            .map_err(|e| e.to_string())?
            .ok_or("No display")?;
        let win = tauri::WebviewWindowBuilder::new(
            app,
            label,
            tauri::WebviewUrl::App("speed-hud.html?wall=1".into()),
        )
        .title("AgentHUD City")
        .decorations(false)
        .skip_taskbar(true)
        .shadow(false)
        .visible(false)
        .focused(false)
        .focusable(false)
        .merged_renderer()
        .build()
        .map_err(|e| e.to_string())?;
        if let Err(e) = attach(&win, mon.size().width as i32, mon.size().height as i32) {
            let _ = win.destroy();
            return Err(e);
        }
        Ok(())
    }
}

#[cfg(windows)]
fn attach(win: &tauri::WebviewWindow, w: i32, h: i32) -> Result<(), String> {
    use windows::{
        core::w,
        Win32::{
            Foundation::{HWND, LPARAM, POINT, WPARAM},
            Graphics::Gdi::ScreenToClient,
            UI::WindowsAndMessaging::*,
        },
    };
    let hwnd = win.hwnd().map_err(|e| e.to_string())?;
    // Only attach our own hidden child to a desktop background layer. Never
    // show a top-level fullscreen window when Explorer lacks a suitable host.
    unsafe {
        let prog = FindWindowW(w!("Progman"), None).map_err(|e| e.to_string())?;
        let _ = SendMessageTimeoutW(
            prog,
            0x052c,
            WPARAM(0xd),
            LPARAM(1),
            SMTO_ABORTIFHUNG,
            500,
            None,
        );
        let mut host = None;
        if FindWindowExW(Some(prog), None, w!("SHELLDLL_DefView"), None).is_ok() {
            host = FindWindowExW(Some(prog), None, w!("WorkerW"), None).ok();
        }
        let mut after = None;
        while host.is_none() {
            let Ok(top) = FindWindowExW(None, after, None, None) else {
                break;
            };
            if FindWindowExW(Some(top), None, w!("SHELLDLL_DefView"), None).is_ok() {
                host = FindWindowExW(None, Some(top), w!("WorkerW"), None).ok();
                break;
            }
            after = Some(top);
        }
        let host = host.ok_or("Explorer desktop layer unavailable")?;
        let mut origin = POINT::default();
        ScreenToClient(host, &mut origin)
            .ok()
            .map_err(|e| e.to_string())?;
        let style = GetWindowLongW(hwnd, GWL_STYLE) as u32;
        SetWindowLongW(hwnd, GWL_STYLE, ((style & !WS_POPUP.0) | WS_CHILD.0) as i32);
        let _ = SetParent(hwnd, Some(host));
        if GetParent(hwnd).ok() != Some(host) {
            return Err("Desktop attachment failed".into());
        }
        SetWindowPos(
            hwnd,
            Some(HWND::default()),
            origin.x,
            origin.y,
            w,
            h,
            SWP_NOACTIVATE | SWP_FRAMECHANGED | SWP_SHOWWINDOW,
        )
        .map_err(|e| e.to_string())?;
    }
    Ok(())
}
