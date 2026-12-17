mod apps;
mod audio_media;
mod cleaner;
mod games;
mod settings;
mod system_tools;
mod telemetry;
mod updater;

use settings::{
    load_settings_from_disk, position_hud_window, position_overlay_window,
    register_hotkeys_best_effort, AppSettings, SettingsState,
};
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State, WindowEvent};
use tauri_plugin_global_shortcut::{Shortcut, ShortcutState};

static HOTKEY_DEBOUNCE: OnceLock<Mutex<HashMap<u32, Instant>>> = OnceLock::new();

pub fn cleanup_on_exit() {
    games::flush_playtime_now();
    system_tools::restore_game_mode_on_exit();
}

fn should_fire_shortcut(shortcut: &Shortcut) -> bool {
    let map = HOTKEY_DEBOUNCE.get_or_init(|| Mutex::new(HashMap::new()));
    let Ok(mut guard) = map.lock() else {
        return true;
    };
    let now = Instant::now();
    let id = shortcut.id();
    if let Some(last) = guard.get(&id) {
        if now.duration_since(*last) < Duration::from_millis(250) {
            return false;
        }
    }
    guard.insert(id, now);
    true
}

struct StartedMinimizedState(pub bool);

#[tauri::command]
fn was_started_minimized(state: State<'_, StartedMinimizedState>) -> bool {
    state.0
}

pub fn show_main(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

pub fn toggle_main(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let visible = win.is_visible().unwrap_or(false);
        let minimized = win.is_minimized().unwrap_or(false);
        let focused = win.is_focused().unwrap_or(false);
        if visible && !minimized && focused {
            let _ = win.hide();
        } else {
            let _ = win.unminimize();
            let _ = win.show();
            let _ = win.set_focus();
        }
    }
}

pub fn toggle_overlay(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("overlay") {
        let visible = win.is_visible().unwrap_or(false);
        if visible {
            let _ = win.hide();
        } else {
            let side = app
                .try_state::<SettingsState>()
                .and_then(|s| s.0.lock().ok().map(|g| g.overlay_side.clone()))
                .unwrap_or_else(|| "left".to_string());
            position_overlay_window(app, &side);
            let _ = win.show();
            let _ = win.set_focus();
            let _ = win.emit("overlay-opened", ());
        }
    }
}

pub fn toggle_hud(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("hud") {
        let visible = win.is_visible().unwrap_or(false);
        if visible {
            let _ = win.hide();
            let _ = app.emit("hud-visibility-changed", false);
        } else {
            let corner = app
                .try_state::<SettingsState>()
                .and_then(|s| s.0.lock().ok().map(|g| g.hud_corner.clone()))
                .unwrap_or_else(|| "top-left".to_string());
            position_hud_window(app, &corner);
            let _ = win.show();
            let _ = win.set_ignore_cursor_events(true);
            #[cfg(windows)]
            settings::apply_topmost_ex_style(&win, true);
            let _ = app.emit("hud-visibility-changed", true);
        }
    }
}

#[tauri::command]
fn show_main_window(app: AppHandle) {
    show_main(&app);
}

#[tauri::command]
fn toggle_main_window(app: AppHandle) {
    toggle_main(&app);
}

#[tauri::command]
fn toggle_overlay_window(app: AppHandle) {
    toggle_overlay(&app);
}

#[tauri::command]
fn hide_overlay_window(app: AppHandle) {
    if let Some(win) = app.get_webview_window("overlay") {
        let _ = win.hide();
    }
}

#[tauri::command]
fn toggle_hud_window(app: AppHandle) {
    toggle_hud(&app);
}

#[tauri::command]
fn get_overlay_visible(app: AppHandle) -> bool {
    app.get_webview_window("overlay")
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false)
}

#[tauri::command]
fn get_hud_visible(app: AppHandle) -> bool {
    app.get_webview_window("hud")
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false)
}

fn matches_shortcut(pressed: &Shortcut, configured: &str) -> bool {
    configured
        .trim()
        .parse::<Shortcut>()
        .map(|s| s.id() == pressed.id())
        .unwrap_or(false)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    if std::env::args().any(|a| a == "--elevated-wait") {
        std::thread::sleep(std::time::Duration::from_millis(650));
    }
    let initial_settings = load_settings_from_disk();
    let silent_boot = std::env::args().any(|a| a == "--autostart")
        && initial_settings.start_minimized_on_autostart;

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.show();
                let _ = win.set_focus();
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--autostart"]),
        ))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state() != ShortcutState::Pressed {
                        return;
                    }
                    if !should_fire_shortcut(shortcut) {
                        return;
                    }
                    let cfg: AppSettings = app
                        .try_state::<SettingsState>()
                        .and_then(|s| s.0.lock().ok().map(|g| g.clone()))
                        .unwrap_or_default();

                    if matches_shortcut(shortcut, &cfg.hotkey_main) {
                        toggle_main(app);
                    } else if matches_shortcut(shortcut, &cfg.hotkey_overlay) {
                        toggle_overlay(app);
                    } else if matches_shortcut(shortcut, &cfg.hotkey_hud) {
                        toggle_hud(app);
                    } else if matches_shortcut(shortcut, &cfg.hotkey_borderless) {
                        let _ = system_tools::toggle_foreground_borderless(app.clone());
                    }
                })
                .build(),
        )
        .manage(SettingsState(Mutex::new(initial_settings.clone())))
        .manage(StartedMinimizedState(silent_boot))
        .setup(move |app| {
            let handle = app.handle().clone();

            if !silent_boot {
                if let Some(main_win) = handle.get_webview_window("main") {
                    let _ = main_win.show();
                    let _ = main_win.set_focus();
                }
            }

            // Register default/saved hotkeys (best-effort so one conflict never blocks the others)
            register_hotkeys_best_effort(&handle, &initial_settings);
            position_overlay_window(&handle, &initial_settings.overlay_side);
            position_hud_window(&handle, &initial_settings.hud_corner);

            // Tray menu
            let open_item = MenuItem::with_id(app, "open", "Открыть RoyPC", true, None::<&str>)?;
            let overlay_item =
                MenuItem::with_id(app, "overlay", "Боковая шторка", true, None::<&str>)?;
            let hud_item = MenuItem::with_id(app, "hud", "Mini-HUD", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Выход", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open_item, &overlay_item, &hud_item, &quit_item])?;

            let mut tray_builder = TrayIconBuilder::new()
                .menu(&menu)
                .tooltip("RoyPC — Центр управления")
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => show_main(app),
                    "overlay" => toggle_overlay(app),
                    "hud" => toggle_hud(app),
                    "quit" => {
                        cleanup_on_exit();
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        toggle_main(tray.app_handle());
                    }
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }
            tray_builder.build(app)?;

            // Close main window -> hide to tray when enabled
            if let Some(main_win) = app.get_webview_window("main") {
                let app_for_close = handle.clone();
                main_win.on_window_event(move |event| {
                    if let WindowEvent::CloseRequested { api, .. } = event {
                        let minimize = app_for_close
                            .try_state::<SettingsState>()
                            .and_then(|s| s.0.lock().ok().map(|g| g.minimize_to_tray))
                            .unwrap_or(true);
                        if minimize {
                            api.prevent_close();
                            settings::resume_hotkeys_if_paused(&app_for_close);
                            if let Some(w) = app_for_close.get_webview_window("main") {
                                let _ = w.hide();
                            }
                        } else {
                            cleanup_on_exit();
                            app_for_close.exit(0);
                        }
                    }
                });
            }

            // Start smart background telemetry loop & non-Steam playtime tracker
            let handle_for_playtime = app.handle().clone();
            telemetry::spawn_telemetry_loop(handle);
            games::spawn_playtime_tracker(handle_for_playtime);

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            settings::get_settings,
            settings::save_settings,
            settings::set_hotkeys_paused,
            telemetry::get_system_specs,
            telemetry::kill_process,
            apps::get_catalog,
            apps::scan_installed_and_updates,
            apps::install_app,
            apps::update_app,
            apps::update_all_apps,
            apps::uninstall_app,
            apps::cancel_active_app_action,
            apps::open_downloads_folder,
            games::scan_game_library,
            games::launch_game,
            games::install_library_game,
            games::uninstall_library_game,
            games::save_library_user_data,
            games::get_favorite_games,
            games::pick_exe_file,
            was_started_minimized,
            audio_media::get_audio_sessions,
            audio_media::set_master_volume,
            audio_media::set_app_volume,
            audio_media::media_control,
            cleaner::scan_cleaner,
            cleaner::run_cleaner,
            cleaner::analyze_disk_usage,
            cleaner::reveal_in_explorer,
            system_tools::is_elevated,
            system_tools::restart_as_admin,
            system_tools::get_startup_items,
            system_tools::toggle_startup_item,
            system_tools::get_game_mode_state,
            system_tools::set_game_mode,
            system_tools::run_ping_check,
            system_tools::flush_network,
            system_tools::get_gaming_notes,
            system_tools::save_gaming_notes,
            system_tools::toggle_foreground_borderless,
            system_tools::get_shutdown_timer,
            system_tools::start_shutdown_countdown,
            system_tools::start_shutdown_on_download_done,
            system_tools::cancel_shutdown_timer,
            updater::check_app_update,
            updater::install_app_update,
            show_main_window,
            toggle_main_window,
            toggle_overlay_window,
            hide_overlay_window,
            toggle_hud_window,
            get_overlay_visible,
            get_hud_visible,
        ])
        .run(tauri::generate_context!())
        .expect("error while running RoyPC");
}
