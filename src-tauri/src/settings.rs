use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, Position, State};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut};

static HOTKEYS_PAUSED: AtomicBool = AtomicBool::new(false);

fn default_true() -> bool {
    true
}

fn default_hotkey_borderless() -> String {
    "CommandOrControl+Alt+F".to_string()
}

fn default_gpu_alert() -> u8 {
    85
}

fn default_disk_alert() -> u16 {
    15
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub show_intro_on_start: bool,
    pub intro_sound_enabled: bool,
    pub minimize_to_tray: bool,
    pub start_with_windows: bool,
    #[serde(default = "default_true")]
    pub start_minimized_on_autostart: bool,
    pub hotkey_main: String,
    pub hotkey_overlay: String,
    pub hotkey_hud: String,
    #[serde(default = "default_hotkey_borderless")]
    pub hotkey_borderless: String,
    pub overlay_side: String,
    pub hud_corner: String,
    pub hud_opacity: u8,
    pub hud_show_cpu: bool,
    pub hud_show_gpu: bool,
    pub hud_show_temp: bool,
    pub hud_show_ram: bool,
    pub hud_show_net: bool,
    pub game_mode_apps_to_close: Vec<String>,
    pub nvidia_cleanup_days: u32,
    #[serde(default = "default_true")]
    pub health_alerts_enabled: bool,
    #[serde(default = "default_gpu_alert")]
    pub alert_gpu_temp_c: u8,
    #[serde(default = "default_disk_alert")]
    pub alert_low_disk_gb: u16,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            show_intro_on_start: true,
            intro_sound_enabled: true,
            minimize_to_tray: true,
            start_with_windows: false,
            start_minimized_on_autostart: true,
            hotkey_main: "CommandOrControl+Alt+R".to_string(),
            hotkey_overlay: "CommandOrControl+Alt+O".to_string(),
            hotkey_hud: "CommandOrControl+Alt+Y".to_string(),
            hotkey_borderless: "CommandOrControl+Alt+F".to_string(),
            overlay_side: "left".to_string(),
            hud_corner: "top-left".to_string(),
            hud_opacity: 88,
            hud_show_cpu: true,
            hud_show_gpu: true,
            hud_show_temp: true,
            hud_show_ram: true,
            hud_show_net: false,
            game_mode_apps_to_close: vec![
                "opera.exe".to_string(),
                "chrome.exe".to_string(),
                "qbittorrent.exe".to_string(),
            ],
            nvidia_cleanup_days: 60,
            health_alerts_enabled: true,
            alert_gpu_temp_c: 85,
            alert_low_disk_gb: 15,
        }
    }
}

pub struct SettingsState(pub std::sync::Mutex<AppSettings>);

fn settings_path() -> PathBuf {
    let base = std::env::var("APPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|_| std::env::temp_dir());
    base.join("RoyPC").join("settings.json")
}

pub fn load_settings_from_disk() -> AppSettings {
    let path = settings_path();
    if let Ok(raw) = fs::read_to_string(&path) {
        if let Ok(parsed) = serde_json::from_str::<AppSettings>(&raw) {
            return parsed;
        }
    }
    AppSettings::default()
}

pub fn write_settings_to_disk(settings: &AppSettings) -> Result<(), String> {
    let path = settings_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Не удалось создать папку настроек: {e}"))?;
    }
    let json = serde_json::to_string_pretty(settings)
        .map_err(|e| format!("Ошибка сериализации настроек: {e}"))?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, &json).map_err(|e| format!("Не удалось сохранить настройки: {e}"))?;
    fs::rename(&tmp, &path).map_err(|e| format!("Не удалось обновить файл настроек: {e}"))?;
    Ok(())
}

#[cfg(windows)]
pub fn apply_topmost_ex_style(win: &tauri::WebviewWindow, no_activate: bool) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{
        GetWindowLongW, SetWindowLongW, SetWindowPos, GWL_EXSTYLE, HWND_TOPMOST, SWP_NOACTIVATE,
        SWP_NOMOVE, SWP_NOSIZE, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
    };

    if let Ok(raw_hwnd) = win.hwnd() {
        let hwnd = HWND(raw_hwnd.0);
        unsafe {
            let mut ex = GetWindowLongW(hwnd, GWL_EXSTYLE);
            ex |= WS_EX_TOOLWINDOW.0 as i32;
            if no_activate {
                ex |= WS_EX_NOACTIVATE.0 as i32;
            }
            SetWindowLongW(hwnd, GWL_EXSTYLE, ex);
            let _ = SetWindowPos(
                hwnd,
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            );
        }
    }
}

#[cfg(windows)]
fn target_monitor_for_overlay(win: &tauri::WebviewWindow) -> Option<tauri::Monitor> {
    use windows::Win32::Foundation::RECT;
    use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowRect, IsIconic};

    let fg = unsafe { GetForegroundWindow() };
    if !fg.0.is_null() && unsafe { !IsIconic(fg).as_bool() } {
        let mut rect = RECT::default();
        if unsafe { GetWindowRect(fg, &mut rect) }.is_ok() {
            let cx = (rect.left + rect.right) / 2;
            let cy = (rect.top + rect.bottom) / 2;
            if let Ok(monitors) = win.available_monitors() {
                for m in monitors {
                    let mp = m.position();
                    let ms = m.size();
                    if cx >= mp.x
                        && cx < mp.x + ms.width as i32
                        && cy >= mp.y
                        && cy < mp.y + ms.height as i32
                    {
                        return Some(m);
                    }
                }
            }
        }
    }
    win.primary_monitor().ok().flatten()
}

pub fn position_overlay_window(app: &AppHandle, side: &str) {
    if let Some(win) = app.get_webview_window("overlay") {
        #[cfg(windows)]
        let monitor_opt = target_monitor_for_overlay(&win);
        #[cfg(not(windows))]
        let monitor_opt = win.primary_monitor().ok().flatten();

        if let Some(monitor) = monitor_opt {
            let size = monitor.size();
            let pos = monitor.position();
            let scale = monitor.scale_factor();
            let width = ((390.0 * scale).min((size.width as f64) * 0.92)).round() as i32;
            let max_h = (size.height as f64 - 24.0 * scale).max(320.0);
            let height = (900.0 * scale).min(max_h).round() as i32;
            let y = pos.y + ((size.height as i32 - height) / 2);
            let x = if side == "right" {
                pos.x + size.width as i32 - width
            } else {
                pos.x
            };
            let _ = win.set_size(tauri::PhysicalSize::new(width as u32, height as u32));
            let _ = win.set_position(Position::Physical(PhysicalPosition::new(x, y)));
        }
        #[cfg(windows)]
        apply_topmost_ex_style(&win, false);
    }
}

pub fn position_hud_window(app: &AppHandle, corner: &str) {
    if let Some(win) = app.get_webview_window("hud") {
        #[cfg(windows)]
        let monitor_opt = target_monitor_for_overlay(&win);
        #[cfg(not(windows))]
        let monitor_opt = win.primary_monitor().ok().flatten();

        if let Some(monitor) = monitor_opt {
            let size = monitor.size();
            let pos = monitor.position();
            let scale = monitor.scale_factor();
            let width = (620.0 * scale).round() as u32;
            let height = (48.0 * scale).round() as u32;
            let _ = win.set_size(tauri::PhysicalSize::new(width, height));

            let margin = (16.0 * scale).round() as i32;
            let taskbar_offset = (48.0 * scale).round() as i32;
            let x = if corner.contains("right") {
                pos.x + size.width as i32 - width as i32 - margin
            } else {
                pos.x + margin
            };
            let y = if corner.contains("bottom") {
                pos.y + size.height as i32 - height as i32 - margin - taskbar_offset
            } else {
                pos.y + margin
            };
            let _ = win.set_position(Position::Physical(PhysicalPosition::new(x, y)));
        }
        let _ = win.set_ignore_cursor_events(true);
        #[cfg(windows)]
        apply_topmost_ex_style(&win, true);
    }
}

pub fn register_hotkeys_with_mode(
    app: &AppHandle,
    settings: &AppSettings,
    best_effort: bool,
) -> Result<(), String> {
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();

    let pairs = [
        ("главного окна", settings.hotkey_main.as_str()),
        ("боковой шторки", settings.hotkey_overlay.as_str()),
        ("Mini-HUD", settings.hotkey_hud.as_str()),
        ("режима без рамок", settings.hotkey_borderless.as_str()),
    ];

    let mut seen_ids = std::collections::HashSet::new();
    let mut parsed = Vec::new();

    for (label, combo) in pairs {
        let trimmed = combo.trim();
        if trimmed.is_empty() {
            continue;
        }
        match trimmed.parse::<Shortcut>() {
            Ok(sc) => {
                if !seen_ids.insert(sc.id()) {
                    if best_effort {
                        continue;
                    }
                    return Err("Нельзя назначить одну и ту же комбинацию клавиш на два разных действия.".to_string());
                }
                parsed.push((label, trimmed, sc));
            }
            Err(_) => {
                if !best_effort {
                    return Err(format!("Некорректная комбинация клавиш для {label}: {trimmed}"));
                }
            }
        }
    }

    for (label, trimmed, shortcut) in parsed {
        if let Err(_) = gs.register(shortcut) {
            if !best_effort {
                return Err(format!(
                    "Комбинация {trimmed} для {label} уже занята другой программой"
                ));
            }
        }
    }
    Ok(())
}

pub fn register_hotkeys(app: &AppHandle, settings: &AppSettings) -> Result<(), String> {
    register_hotkeys_with_mode(app, settings, false)
}

pub fn register_hotkeys_best_effort(app: &AppHandle, settings: &AppSettings) {
    let _ = register_hotkeys_with_mode(app, settings, true);
}

pub fn resume_hotkeys_if_paused(app: &AppHandle) {
    if HOTKEYS_PAUSED.swap(false, Ordering::SeqCst) {
        if let Some(state) = app.try_state::<SettingsState>() {
            if let Ok(cfg) = state.0.lock() {
                register_hotkeys_best_effort(app, &cfg);
            }
        }
    }
}

#[tauri::command]
pub fn set_hotkeys_paused(app: AppHandle, state: State<'_, SettingsState>, paused: bool) {
    HOTKEYS_PAUSED.store(paused, Ordering::SeqCst);
    if paused {
        let _ = app.global_shortcut().unregister_all();
    } else if let Ok(cfg) = state.0.lock() {
        register_hotkeys_best_effort(&app, &cfg);
    }
}

#[tauri::command]
pub fn get_settings(app: AppHandle, state: State<'_, SettingsState>) -> AppSettings {
    let mut cfg = state
        .0
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| AppSettings::default());
    if let Ok(enabled) = app.autolaunch().is_enabled() {
        cfg.start_with_windows = enabled;
    }
    cfg
}

#[tauri::command]
pub fn save_settings(
    app: AppHandle,
    state: State<'_, SettingsState>,
    new_settings: AppSettings,
) -> Result<AppSettings, String> {
    let previous = state
        .0
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| AppSettings::default());

    if previous.hotkey_main != new_settings.hotkey_main
        || previous.hotkey_overlay != new_settings.hotkey_overlay
        || previous.hotkey_hud != new_settings.hotkey_hud
        || previous.hotkey_borderless != new_settings.hotkey_borderless
    {
        if let Err(err) = register_hotkeys(&app, &new_settings) {
            register_hotkeys_best_effort(&app, &previous);
            HOTKEYS_PAUSED.store(false, Ordering::SeqCst);
            return Err(err);
        }
        HOTKEYS_PAUSED.store(false, Ordering::SeqCst);
    } else {
        resume_hotkeys_if_paused(&app);
    }

    if previous.start_with_windows != new_settings.start_with_windows {
        let autostart = app.autolaunch();
        if new_settings.start_with_windows {
            autostart
                .enable()
                .map_err(|e| format!("Не удалось включить автозапуск Windows: {e}"))?;
        } else {
            autostart
                .disable()
                .map_err(|e| format!("Не удалось отключить автозапуск Windows: {e}"))?;
        }
    }

    if previous.overlay_side != new_settings.overlay_side {
        position_overlay_window(&app, &new_settings.overlay_side);
    }
    if previous.hud_corner != new_settings.hud_corner {
        position_hud_window(&app, &new_settings.hud_corner);
    }

    write_settings_to_disk(&new_settings)?;
    if let Ok(mut guard) = state.0.lock() {
        *guard = new_settings.clone();
    }
    let _ = app.emit("settings-updated", &new_settings);
    Ok(new_settings)
}
