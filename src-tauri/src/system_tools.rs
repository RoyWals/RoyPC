use once_cell::sync::Lazy;
use serde::Serialize;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use sysinfo::{ProcessesToUpdate, System};
use tauri::{AppHandle, Emitter, State};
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

static GAME_MODE_STATE: Lazy<Mutex<(bool, Option<String>, Vec<String>)>> =
    Lazy::new(|| Mutex::new((false, None, Vec::new())));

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

    let hinst = unsafe {
        ShellExecuteW(
            None,
            PCWSTR(verb.as_ptr()),
            PCWSTR(file.as_ptr()),
            PCWSTR::null(),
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
                raw.bytes.first().map(|b| *b == 0x02 || *b == 0x06).unwrap_or(true)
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
        },
        None => GameModeStatus {
            active: false,
            closed_apps: Vec::new(),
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
        let prev_scheme = current_power_scheme_guid();
        // High performance GUID in Windows
        let _ = silent_command("powercfg")
            .args(["/setactive", "8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c"])
            .status();

        let mut sys = System::new();
        sys.refresh_processes(ProcessesToUpdate::All, true);
        let mut closed = Vec::new();
        for (_pid, proc_info) in sys.processes() {
            let pname = proc_info.name().to_string_lossy().to_lowercase();
            if apps_to_close
                .iter()
                .any(|target| pname == target.to_lowercase())
            {
                if proc_info.kill() && !closed.contains(&pname) {
                    closed.push(pname);
                }
            }
        }

        gm.0 = true;
        gm.1 = prev_scheme;
        gm.2 = closed.clone();
        let status = GameModeStatus {
            active: true,
            closed_apps: closed,
        };
        let _ = app.emit("game-mode-changed", &status);
        Ok(status)
    } else {
        if let Some(prev) = gm.1.take() {
            let _ = silent_command("powercfg").args(["/setactive", &prev]).status();
        }
        gm.0 = false;
        gm.2.clear();
        let status = GameModeStatus {
            active: false,
            closed_apps: Vec::new(),
        };
        let _ = app.emit("game-mode-changed", &status);
        Ok(status)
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
            let start = Instant::now();
            let res = tokio::time::timeout(
                Duration::from_secs(3),
                tokio::net::TcpStream::connect(host),
            )
            .await;
            let (reachable, latency_ms) = match res {
                Ok(Ok(_)) => (true, Some(start.elapsed().as_millis() as u64)),
                _ => (false, None),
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
