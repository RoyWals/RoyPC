use once_cell::sync::Lazy;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use sysinfo::{Networks, ProcessesToUpdate, System};
use tauri::{AppHandle, Emitter, Manager, State};
use winreg::enums::{HKEY_CURRENT_USER, KEY_READ, KEY_SET_VALUE};
use winreg::RegKey;

use crate::settings::SettingsState;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

fn silent_command(program: &str) -> std::process::Command {
    let mut cmd = std::process::Command::new(program);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StartupItem {
    pub id: String,
    pub name: String,
    pub command: String,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GameModeStatus {
    pub active: bool,
    pub closed_apps: Vec<String>,
    pub power_switched: bool,
    pub summary: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PingTargetResult {
    pub label: String,
    pub region: String,
    pub host: String,
    pub latency_ms: Option<u64>,
    pub reachable: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PingCheckReport {
    pub targets: Vec<PingTargetResult>,
    pub summary: String,
}

static GAME_MODE_STATE: Lazy<Mutex<(bool, Option<String>, Vec<String>, bool, String)>> =
    Lazy::new(|| Mutex::new((false, None, Vec::new(), false, String::new())));

#[cfg(windows)]
pub fn check_is_elevated() -> bool {
    use windows::Win32::Foundation::{CloseHandle, HANDLE};
    use windows::Win32::Security::{
        GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY,
    };
    use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

    unsafe {
        let mut token = HANDLE::default();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token).is_err() {
            return false;
        }
        let mut elevation = TOKEN_ELEVATION::default();
        let mut size = 0u32;
        let ok = GetTokenInformation(
            token,
            TokenElevation,
            Some(&mut elevation as *mut _ as *mut _),
            std::mem::size_of::<TOKEN_ELEVATION>() as u32,
            &mut size,
        )
        .is_ok();
        let _ = CloseHandle(token);
        ok && elevation.TokenIsElevated != 0
    }
}

#[cfg(not(windows))]
pub fn check_is_elevated() -> bool {
    false
}

#[tauri::command]
pub fn is_elevated() -> bool {
    check_is_elevated()
}

#[cfg(windows)]
#[tauri::command]
pub fn restart_as_admin(app: tauri::AppHandle) -> Result<(), String> {
    use windows::core::PCWSTR;
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    let exe = std::env::current_exe().map_err(|e| format!("Не найден путь к программе: {e}"))?;
    let verb: Vec<u16> = "runas\0".encode_utf16().collect();
    let file: Vec<u16> = exe
        .to_string_lossy()
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();

    let args_vec: Vec<u16> = "--elevated-wait\0".encode_utf16().collect();

    let hinst = unsafe {
        ShellExecuteW(
            None,
            PCWSTR(verb.as_ptr()),
            PCWSTR(file.as_ptr()),
            PCWSTR(args_vec.as_ptr()),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        )
    };

    if hinst.0 as isize > 32 {
        app.exit(0);
        Ok(())
    } else {
        Err("Запрос прав администратора был отменён.".to_string())
    }
}

#[cfg(not(windows))]
#[tauri::command]
pub fn restart_as_admin(_app: tauri::AppHandle) -> Result<(), String> {
    Err("Не поддерживается на этой платформе.".to_string())
}

#[tauri::command]
pub fn get_startup_items() -> Vec<StartupItem> {
    let mut items = Vec::new();
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let Ok(run_key) = hkcu.open_subkey_with_flags(
        r"Software\Microsoft\Windows\CurrentVersion\Run",
        KEY_READ,
    ) else {
        return items;
    };

    let approved_key = hkcu
        .open_subkey_with_flags(
            r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run",
            KEY_READ,
        )
        .ok();

    for (name, val) in run_key.enum_values().flatten() {
        let cmd = val.to_string();
        let enabled = if let Some(ref ak) = approved_key {
            if let Ok(raw) = ak.get_raw_value(&name) {
                raw.bytes.first().map(|b| *b % 2 == 0).unwrap_or(true)
            } else {
                true
            }
        } else {
            true
        };
        items.push(StartupItem {
            id: name.clone(),
            name,
            command: cmd,
            enabled,
        });
    }
    items.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    items
}

#[tauri::command]
pub fn toggle_startup_item(id: String, enabled: bool) -> Result<(), String> {
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let (approved, _) = hkcu
        .create_subkey_with_flags(
            r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run",
            KEY_SET_VALUE | KEY_READ,
        )
        .map_err(|e| format!("Не удалось открыть параметры автозапуска: {e}"))?;

    let flag: u8 = if enabled { 0x02 } else { 0x03 };
    let data = vec![flag, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    let reg_val = winreg::RegValue {
        bytes: data,
        vtype: winreg::enums::RegType::REG_BINARY,
    };
    approved
        .set_raw_value(&id, &reg_val)
        .map_err(|e| format!("Не удалось изменить автозапуск: {e}"))?;
    Ok(())
}

fn current_power_scheme_guid() -> Option<String> {
    let out = silent_command("powercfg").arg("/getactivescheme").output().ok()?;
    let text = String::from_utf8_lossy(&out.stdout);
    text.split_whitespace()
        .find(|w| w.len() == 36 && w.chars().filter(|c| *c == '-').count() == 4)
        .map(|s| s.to_string())
}

#[tauri::command]
pub fn get_game_mode_state() -> GameModeStatus {
    let guard = GAME_MODE_STATE.lock().ok();
    match guard {
        Some(g) => GameModeStatus {
            active: g.0,
            closed_apps: g.2.clone(),
            power_switched: g.3,
            summary: g.4.clone(),
        },
        None => GameModeStatus {
            active: false,
            closed_apps: Vec::new(),
            power_switched: false,
            summary: String::new(),
        },
    }
}

#[tauri::command]
pub fn set_game_mode(
    app: AppHandle,
    state: State<'_, SettingsState>,
    enabled: bool,
) -> Result<GameModeStatus, String> {
    let apps_to_close = state
        .0
        .lock()
        .map(|s| s.game_mode_apps_to_close.clone())
        .unwrap_or_default();

    let mut gm = GAME_MODE_STATE
        .lock()
        .map_err(|_| "Ошибка состояния игрового режима".to_string())?;

    if enabled {
        let prev_scheme = if gm.0 {
            gm.1.clone()
        } else {
            current_power_scheme_guid()
        };
        // High performance GUID in Windows
        let power_switched = silent_command("powercfg")
            .args(["/setactive", "8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c"])
            .status()
            .map(|s| s.success())
            .unwrap_or(false);

        let protected = [
            "system",
            "csrss.exe",
            "wininit.exe",
            "winlogon.exe",
            "services.exe",
            "lsass.exe",
            "svchost.exe",
            "dwm.exe",
            "explorer.exe",
            "smss.exe",
            "roypc.exe",
        ];

        let mut sys = System::new();
        sys.refresh_processes(ProcessesToUpdate::All, true);
        let mut closed = if gm.0 { gm.2.clone() } else { Vec::new() };
        for (_pid, proc_info) in sys.processes() {
            let pname = proc_info.name().to_string_lossy().to_lowercase();
            if protected.contains(&pname.as_str()) {
                continue;
            }
            let pname_base = pname.strip_suffix(".exe").unwrap_or(&pname);
            if apps_to_close.iter().any(|target| {
                let t = target.trim().to_lowercase();
                let t_base = t.strip_suffix(".exe").unwrap_or(&t);
                !t.is_empty() && (pname == t || pname_base == t_base)
            }) {
                if proc_info.kill() && !closed.contains(&pname) {
                    closed.push(pname);
                }
            }
        }

        let summary = match (power_switched, closed.is_empty()) {
            (true, false) => format!("Питание: Максимум · Закрыто: {}", closed.join(", ")),
            (true, true) => "Питание: Максимум (лишних программ не найдено)".to_string(),
            (false, false) => format!(
                "Закрыто: {} (схема питания управляется системой)",
                closed.join(", ")
            ),
            (false, true) => {
                "Игровой режим включён (схема питания управляется системой)".to_string()
            }
        };

        gm.0 = true;
        gm.1 = prev_scheme;
        gm.2 = closed.clone();
        gm.3 = power_switched;
        gm.4 = summary.clone();
        let status = GameModeStatus {
            active: true,
            closed_apps: closed,
            power_switched,
            summary,
        };
        let _ = app.emit("game-mode-changed", &status);
        Ok(status)
    } else {
        if let Some(prev) = gm.1.take() {
            let _ = silent_command("powercfg").args(["/setactive", &prev]).status();
        }
        gm.0 = false;
        gm.2.clear();
        gm.3 = false;
        gm.4.clear();
        let status = GameModeStatus {
            active: false,
            closed_apps: Vec::new(),
            power_switched: false,
            summary: "Обычный режим питания восстановлен.".to_string(),
        };
        let _ = app.emit("game-mode-changed", &status);
        Ok(status)
    }
}

pub fn restore_game_mode_on_exit() {
    if let Ok(mut gm) = GAME_MODE_STATE.lock() {
        if gm.0 {
            if let Some(prev) = gm.1.take() {
                let _ = silent_command("powercfg").args(["/setactive", &prev]).status();
            }
            gm.0 = false;
            gm.2.clear();
            gm.3 = false;
            gm.4.clear();
        }
    }
}

#[tauri::command]
pub async fn run_ping_check() -> PingCheckReport {
    let targets_def = vec![
        ("Яндекс", "РФ", "ya.ru:443"),
        ("ВКонтакте", "РФ", "vk.com:443"),
        ("Steam", "Игры", "steamcommunity.com:443"),
        ("Discord", "Зарубеж", "discord.com:443"),
        ("Cloudflare", "Мир", "1.1.1.1:443"),
    ];

    let mut handles = Vec::new();
    for (label, region, host) in targets_def {
        handles.push(tokio::spawn(async move {
            let resolved = tokio::time::timeout(
                Duration::from_secs(2),
                tokio::net::lookup_host(host),
            )
            .await
            .ok()
            .and_then(|r| r.ok())
            .and_then(|mut it| it.next());

            let (reachable, latency_ms) = if let Some(addr) = resolved {
                let start = Instant::now();
                let res = tokio::time::timeout(
                    Duration::from_secs(3),
                    tokio::net::TcpStream::connect(addr),
                )
                .await;
                match res {
                    Ok(Ok(_)) => (true, Some(start.elapsed().as_millis() as u64)),
                    _ => (false, None),
                }
            } else {
                (false, None)
            };
            PingTargetResult {
                label: label.to_string(),
                region: region.to_string(),
                host: host.replace(":443", ""),
                latency_ms,
                reachable,
            }
        }));
    }

    let mut results = Vec::new();
    for h in handles {
        if let Ok(item) = h.await {
            results.push(item);
        }
    }

    let rf_ok = results.iter().any(|r| r.region == "РФ" && r.reachable);
    let global_ok = results
        .iter()
        .filter(|r| r.region != "РФ")
        .any(|r| r.reachable);

    let summary = match (rf_ok, global_ok) {
        (true, true) => "Интернет и зарубежные сервисы работают стабильно.".to_string(),
        (true, false) => {
            "Интернет по РФ работает, но зарубежные сервисы не отвечают — возможно, нужен VPN."
                .to_string()
        }
        (false, _) => "Нет ответа от сети. Проверьте Wi-Fi, кабель или нажмите «Освежить сеть»."
            .to_string(),
    };

    PingCheckReport {
        targets: results,
        summary,
    }
}

#[tauri::command]
pub async fn flush_network() -> Result<String, String> {
    let out = tokio::task::spawn_blocking(|| {
        silent_command("ipconfig").arg("/flushdns").output()
    })
    .await
    .map_err(|e| format!("Ошибка: {e}"))?
    .map_err(|e| format!("Не удалось сбросить сетевой кэш: {e}"))?;

    if out.status.success() {
        Ok("Сетевой кэш успешно обновлён!".to_string())
    } else {
        Err("Не удалось обновить сетевой кэш.".to_string())
    }
}

// ---------- Gaming Notes ----------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GamingNote {
    pub id: String,
    pub title: String,
    pub content: String,
    pub updated_at: u64,
}

fn notes_path() -> PathBuf {
    let base = std::env::var("APPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|_| std::env::temp_dir());
    base.join("RoyPC").join("notes.json")
}

#[tauri::command]
pub fn get_gaming_notes() -> Vec<GamingNote> {
    let path = notes_path();
    if let Ok(raw) = std::fs::read_to_string(&path) {
        if let Ok(list) = serde_json::from_str::<Vec<GamingNote>>(&raw) {
            if !list.is_empty() {
                return list;
            }
        }
    }
    vec![GamingNote {
        id: "note-default".to_string(),
        title: "Заметки к игре".to_string(),
        content: String::new(),
        updated_at: 0,
    }]
}

#[tauri::command]
pub fn save_gaming_notes(notes: Vec<GamingNote>) -> Result<Vec<GamingNote>, String> {
    let path = notes_path();
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("Ошибка создания папки: {e}"))?;
    }
    let json = serde_json::to_string_pretty(&notes).map_err(|e| format!("Ошибка: {e}"))?;
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, &json).map_err(|e| format!("Не удалось сохранить заметки: {e}"))?;
    std::fs::rename(&tmp, &path).map_err(|e| format!("Не удалось обновить заметки: {e}"))?;
    Ok(notes)
}

// ---------- Borderless Fullscreen (F11 fix for Minecraft / windowed games) ----------

#[cfg(windows)]
static BORDERLESS_SAVED: Lazy<
    Mutex<HashMap<isize, (i32, i32, windows::Win32::Foundation::RECT)>>,
> = Lazy::new(|| Mutex::new(HashMap::new()));

#[cfg(windows)]
#[tauri::command]
pub fn toggle_foreground_borderless(app: AppHandle) -> Result<String, String> {
    use windows::Win32::Foundation::{HWND, RECT};
    use windows::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        GetClassNameW, GetForegroundWindow, GetWindowLongW, GetWindowRect, IsIconic, IsWindow,
        SetWindowLongW, SetWindowPos, ShowWindow, GWL_EXSTYLE, GWL_STYLE, HWND_TOP,
        SWP_FRAMECHANGED, SWP_SHOWWINDOW, SW_SHOWMAXIMIZED, WS_CAPTION, WS_EX_DLGMODALFRAME,
        WS_EX_WINDOWEDGE, WS_MAXIMIZE, WS_MAXIMIZEBOX, WS_MINIMIZEBOX, WS_SYSMENU,
        WS_THICKFRAME,
    };

    let fg: HWND = unsafe { GetForegroundWindow() };
    if fg.0.is_null() {
        return Err("Активное окно игры не найдено.".to_string());
    }
    if unsafe { IsIconic(fg).as_bool() } {
        return Err("Свёрнутое окно нельзя перевести в режим без рамок.".to_string());
    }

    // Do not modify RoyPC's own windows
    let hotkey_hint = app
        .try_state::<SettingsState>()
        .and_then(|s| s.0.lock().ok().map(|g| g.hotkey_borderless.clone()))
        .unwrap_or_else(|| "Ctrl+Alt+F".to_string())
        .replace("CommandOrControl", "Ctrl");
    for label in ["main", "overlay", "hud"] {
        if let Some(w) = app.get_webview_window(label) {
            if let Ok(hwnd) = w.hwnd() {
                if hwnd.0 == fg.0 {
                    return Err(format!(
                        "Сначала переключитесь на окно игры, затем нажмите {hotkey_hint}."
                    ));
                }
            }
        }
    }

    let mut class_buf = [0u16; 128];
    let len = unsafe { GetClassNameW(fg, &mut class_buf) };
    let class_name = String::from_utf16_lossy(&class_buf[..len as usize]);
    if matches!(
        class_name.as_str(),
        "Progman"
            | "WorkerW"
            | "Shell_TrayWnd"
            | "Shell_SecondaryTrayWnd"
            | "Windows.UI.Core.CoreWindow"
            | "#32770"
    ) {
        return Err("Нельзя перевести системное окно в режим без рамок.".to_string());
    }

    let key = fg.0 as isize;
    let mut map = BORDERLESS_SAVED
        .lock()
        .map_err(|_| "Ошибка состояния окна".to_string())?;

    // Prune closed windows so recycled HWNDs never collide with stale entries
    map.retain(|&hwnd_val, _| unsafe { IsWindow(HWND(hwnd_val as *mut _)).as_bool() });

    if let Some((orig_style, orig_ex, orig_rect)) = map.remove(&key) {
        unsafe {
            SetWindowLongW(fg, GWL_STYLE, orig_style);
            SetWindowLongW(fg, GWL_EXSTYLE, orig_ex);
            let _ = SetWindowPos(
                fg,
                HWND_TOP,
                orig_rect.left,
                orig_rect.top,
                orig_rect.right - orig_rect.left,
                orig_rect.bottom - orig_rect.top,
                SWP_FRAMECHANGED | SWP_SHOWWINDOW,
            );
            if (orig_style & (WS_MAXIMIZE.0 as i32)) != 0 {
                let _ = ShowWindow(fg, SW_SHOWMAXIMIZED);
            }
        }
        if let Some(hud) = app.get_webview_window("hud") {
            if hud.is_visible().unwrap_or(false) {
                crate::settings::apply_topmost_ex_style(&hud, true);
            }
        }
        let msg = "Обычный режим окна восстановлен.".to_string();
        let _ = app.emit("borderless-toggled", &msg);
        return Ok(msg);
    }

    let mut orig_rect = RECT::default();
    unsafe {
        let _ = GetWindowRect(fg, &mut orig_rect);
    }
    let orig_style = unsafe { GetWindowLongW(fg, GWL_STYLE) };
    let orig_ex = unsafe { GetWindowLongW(fg, GWL_EXSTYLE) };

    let monitor = unsafe { MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST) };
    let mut mi = MONITORINFO {
        cbSize: std::mem::size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    if !unsafe { GetMonitorInfoW(monitor, &mut mi) }.as_bool() {
        return Err("Не удалось определить размеры монитора.".to_string());
    }
    let rc = mi.rcMonitor;

    let strip_style = (WS_CAPTION.0
        | WS_THICKFRAME.0
        | WS_MINIMIZEBOX.0
        | WS_MAXIMIZEBOX.0
        | WS_SYSMENU.0
        | WS_MAXIMIZE.0) as i32;
    let strip_ex = (WS_EX_DLGMODALFRAME.0 | WS_EX_WINDOWEDGE.0) as i32;

    map.insert(key, (orig_style, orig_ex, orig_rect));
    unsafe {
        SetWindowLongW(fg, GWL_STYLE, orig_style & !strip_style);
        SetWindowLongW(fg, GWL_EXSTYLE, orig_ex & !strip_ex);
        let _ = SetWindowPos(
            fg,
            HWND_TOP,
            rc.left,
            rc.top,
            rc.right - rc.left,
            rc.bottom - rc.top,
            SWP_FRAMECHANGED | SWP_SHOWWINDOW,
        );
    }

    if let Some(hud) = app.get_webview_window("hud") {
        if hud.is_visible().unwrap_or(false) {
            crate::settings::apply_topmost_ex_style(&hud, true);
        }
    }

    let msg = "Окно переведено в полный экран без рамок!".to_string();
    let _ = app.emit("borderless-toggled", &msg);
    Ok(msg)
}

#[cfg(not(windows))]
#[tauri::command]
pub fn toggle_foreground_borderless(_app: AppHandle) -> Result<String, String> {
    Err("Доступно только на Windows.".to_string())
}

// ---------- PC Shutdown Timer & Network-Idle Auto-Shutdown ----------

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ShutdownTimerState {
    pub active: bool,
    pub mode: String,
    pub remaining_seconds: u64,
    pub low_speed_seconds: u64,
    pub threshold_kbps: u64,
    pub current_down_kbps: f64,
    pub shutting_down: bool,
}

static SHUTDOWN_STATE: Lazy<Mutex<ShutdownTimerState>> =
    Lazy::new(|| Mutex::new(ShutdownTimerState::default()));
static SHUTDOWN_TASK_GEN: Lazy<Mutex<u64>> = Lazy::new(|| Mutex::new(0));
static SHUTDOWN_DISPATCHED: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

#[tauri::command]
pub fn get_shutdown_timer() -> ShutdownTimerState {
    SHUTDOWN_STATE
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default()
}

#[tauri::command]
pub fn cancel_shutdown_timer(app: AppHandle) -> ShutdownTimerState {
    if let Ok(mut gen) = SHUTDOWN_TASK_GEN.lock() {
        *gen = gen.wrapping_add(1);
    }
    if SHUTDOWN_DISPATCHED.swap(false, std::sync::atomic::Ordering::SeqCst) {
        let _ = silent_command("shutdown").arg("/a").output();
    }
    let reset = ShutdownTimerState {
        active: false,
        mode: "none".to_string(),
        ..Default::default()
    };
    if let Ok(mut st) = SHUTDOWN_STATE.lock() {
        *st = reset.clone();
    }
    let _ = app.emit("shutdown-timer-tick", &reset);
    reset
}

#[tauri::command]
pub fn start_shutdown_countdown(app: AppHandle, minutes: u32) -> ShutdownTimerState {
    if SHUTDOWN_DISPATCHED.swap(false, std::sync::atomic::Ordering::SeqCst) {
        let _ = silent_command("shutdown").arg("/a").output();
    }
    let secs = (minutes.clamp(1, 1440) as u64) * 60;
    let gen_id = if let Ok(mut gen) = SHUTDOWN_TASK_GEN.lock() {
        *gen = gen.wrapping_add(1);
        *gen
    } else {
        1
    };

    let init = ShutdownTimerState {
        active: true,
        mode: "countdown".to_string(),
        remaining_seconds: secs,
        low_speed_seconds: 0,
        threshold_kbps: 0,
        current_down_kbps: 0.0,
        shutting_down: false,
    };
    if let Ok(mut st) = SHUTDOWN_STATE.lock() {
        *st = init.clone();
    }
    let _ = app.emit("shutdown-timer-tick", &init);

    let deadline = Instant::now() + Duration::from_secs(secs);
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(Duration::from_secs(1));
            let current_gen = SHUTDOWN_TASK_GEN.lock().map(|g| *g).unwrap_or(0);
            if current_gen != gen_id {
                break;
            }
            let now = Instant::now();
            let left = (deadline.saturating_duration_since(now).as_millis() as u64).div_ceil(1000);
            let mut should_shutdown = false;
            let snapshot = {
                let Ok(mut st) = SHUTDOWN_STATE.lock() else {
                    break;
                };
                if !st.active || st.mode != "countdown" {
                    break;
                }
                if left > 0 {
                    st.remaining_seconds = left;
                } else {
                    st.remaining_seconds = 15;
                    st.shutting_down = true;
                    should_shutdown = true;
                }
                st.clone()
            };
            let _ = app.emit("shutdown-timer-tick", &snapshot);
            if should_shutdown {
                let ok = silent_command("shutdown")
                    .args(["/s", "/t", "15"])
                    .status()
                    .map(|s| s.success())
                    .unwrap_or(false);
                if !ok {
                    if let Ok(mut st) = SHUTDOWN_STATE.lock() {
                        st.active = false;
                        st.shutting_down = false;
                        st.remaining_seconds = 0;
                        let snap = st.clone();
                        drop(st);
                        let _ = app.emit("shutdown-timer-tick", &snap);
                    }
                    break;
                }
                SHUTDOWN_DISPATCHED.store(true, std::sync::atomic::Ordering::SeqCst);
                let grace_deadline = Instant::now() + Duration::from_secs(15);
                loop {
                    std::thread::sleep(Duration::from_secs(1));
                    let cur_gen = SHUTDOWN_TASK_GEN.lock().map(|g| *g).unwrap_or(0);
                    if cur_gen != gen_id {
                        break;
                    }
                    let grace_left = (grace_deadline
                        .saturating_duration_since(Instant::now())
                        .as_millis() as u64)
                        .div_ceil(1000);
                    let mut done = false;
                    let grace_snap = {
                        let Ok(mut st) = SHUTDOWN_STATE.lock() else {
                            break;
                        };
                        if !st.active || !st.shutting_down {
                            break;
                        }
                        if grace_left > 0 {
                            st.remaining_seconds = grace_left;
                        } else {
                            st.remaining_seconds = 0;
                            st.active = false;
                            st.shutting_down = false;
                            done = true;
                        }
                        st.clone()
                    };
                    let _ = app.emit("shutdown-timer-tick", &grace_snap);
                    if done {
                        break;
                    }
                }
                break;
            }
        }
    });

    init
}

#[tauri::command]
pub fn start_shutdown_on_download_done(
    app: AppHandle,
    threshold_kbps: Option<u64>,
) -> ShutdownTimerState {
    if SHUTDOWN_DISPATCHED.swap(false, std::sync::atomic::Ordering::SeqCst) {
        let _ = silent_command("shutdown").arg("/a").output();
    }
    let thresh = threshold_kbps.unwrap_or(200).max(50);
    let gen_id = if let Ok(mut gen) = SHUTDOWN_TASK_GEN.lock() {
        *gen = gen.wrapping_add(1);
        *gen
    } else {
        1
    };

    let init = ShutdownTimerState {
        active: true,
        mode: "download_finish".to_string(),
        remaining_seconds: 180,
        low_speed_seconds: 0,
        threshold_kbps: thresh,
        current_down_kbps: 0.0,
        shutting_down: false,
    };
    if let Ok(mut st) = SHUTDOWN_STATE.lock() {
        *st = init.clone();
    }
    let _ = app.emit("shutdown-timer-tick", &init);

    std::thread::spawn(move || {
        let mut networks = Networks::new_with_refreshed_list();
        loop {
            std::thread::sleep(Duration::from_secs(1));
            let current_gen = SHUTDOWN_TASK_GEN.lock().map(|g| *g).unwrap_or(0);
            if current_gen != gen_id {
                break;
            }
            networks.refresh(true);
            let mut down_bytes = 0u64;
            let mut phys_count = 0usize;
            for (name, data) in &networks {
                if !crate::telemetry::is_virtual_network_iface(name) {
                    down_bytes = down_bytes.saturating_add(data.received());
                    phys_count += 1;
                }
            }
            if phys_count == 0 {
                for (_name, data) in &networks {
                    down_bytes = down_bytes.saturating_add(data.received());
                }
            }
            let down_kbps = (down_bytes as f64) / 1024.0;

            let mut should_shutdown = false;
            let snapshot = {
                let Ok(mut st) = SHUTDOWN_STATE.lock() else {
                    break;
                };
                if !st.active || st.mode != "download_finish" {
                    break;
                }
                st.current_down_kbps = (down_kbps * 10.0).round() / 10.0;
                if down_kbps < st.threshold_kbps as f64 {
                    st.low_speed_seconds = st.low_speed_seconds.saturating_add(1);
                } else {
                    st.low_speed_seconds = 0;
                }
                st.remaining_seconds = 180u64.saturating_sub(st.low_speed_seconds);
                if st.low_speed_seconds >= 180 {
                    st.remaining_seconds = 30;
                    st.shutting_down = true;
                    should_shutdown = true;
                }
                st.clone()
            };
            let _ = app.emit("shutdown-timer-tick", &snapshot);
            if should_shutdown {
                let ok = silent_command("shutdown")
                    .args(["/s", "/t", "30"])
                    .status()
                    .map(|s| s.success())
                    .unwrap_or(false);
                if !ok {
                    if let Ok(mut st) = SHUTDOWN_STATE.lock() {
                        st.active = false;
                        st.shutting_down = false;
                        st.remaining_seconds = 0;
                        let snap = st.clone();
                        drop(st);
                        let _ = app.emit("shutdown-timer-tick", &snap);
                    }
                    break;
                }
                SHUTDOWN_DISPATCHED.store(true, std::sync::atomic::Ordering::SeqCst);
                let grace_deadline = Instant::now() + Duration::from_secs(30);
                loop {
                    std::thread::sleep(Duration::from_secs(1));
                    let cur_gen = SHUTDOWN_TASK_GEN.lock().map(|g| *g).unwrap_or(0);
                    if cur_gen != gen_id {
                        break;
                    }
                    let grace_left = (grace_deadline
                        .saturating_duration_since(Instant::now())
                        .as_millis() as u64)
                        .div_ceil(1000);
                    let mut done = false;
                    let grace_snap = {
                        let Ok(mut st) = SHUTDOWN_STATE.lock() else {
                            break;
                        };
                        if !st.active || !st.shutting_down {
                            break;
                        }
                        if grace_left > 0 {
                            st.remaining_seconds = grace_left;
                        } else {
                            st.remaining_seconds = 0;
                            st.active = false;
                            st.shutting_down = false;
                            done = true;
                        }
                        st.clone()
                    };
                    let _ = app.emit("shutdown-timer-tick", &grace_snap);
                    if done {
                        break;
                    }
                }
                break;
            }
        }
    });

    init
}
