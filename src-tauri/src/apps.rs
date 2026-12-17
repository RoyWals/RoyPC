use futures_util::StreamExt;
use once_cell::sync::Lazy;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::io::{Read, Write};
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};
use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ};
use winreg::RegKey;

static ACTIVE_CHILD_PID: Lazy<Mutex<Option<u32>>> = Lazy::new(|| Mutex::new(None));
static CANCEL_REQUESTED: AtomicBool = AtomicBool::new(false);

fn kill_process_tree(pid: u32) {
    let _ = silent_command("taskkill")
        .args(["/F", "/T", "/PID", &pid.to_string()])
        .status();
    let mut sys = sysinfo::System::new();
    sys.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
    if let Some(p) = sys.process(sysinfo::Pid::from_u32(pid)) {
        let _ = p.kill();
    }
}

#[tauri::command]
pub fn cancel_active_app_action() {
    CANCEL_REQUESTED.store(true, Ordering::SeqCst);
    if let Ok(mut guard) = ACTIVE_CHILD_PID.lock() {
        if let Some(pid) = guard.take() {
            kill_process_tree(pid);
        }
    }
}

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

const EMBEDDED_CATALOG: &str = include_str!("../../catalog.json");
const REMOTE_CATALOG_URL: &str =
    "https://raw.githubusercontent.com/RoyWals/RoyPC/main/catalog.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogApp {
    pub id: String,
    pub name: String,
    pub category: String,
    pub description: String,
    pub publisher: String,
    pub website: String,
    pub install_type: String,
    pub winget_id: Option<String>,
    pub github_repo: Option<String>,
    pub tag_prefix: Option<String>,
    pub asset_pattern: Option<String>,
    pub download_url: Option<String>,
    pub detect_names: Vec<String>,
    pub accent_color: String,
    pub icon_text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogPayload {
    pub version: u32,
    pub updated_at: String,
    pub apps: Vec<CatalogApp>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppStatusInfo {
    pub id: String,
    pub installed: bool,
    pub installed_version: Option<String>,
    pub available_version: Option<String>,
    pub has_update: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppActionProgress {
    pub app_id: String,
    pub stage: String,
    pub percent: Option<u8>,
    pub message: String,
    pub error: Option<String>,
    pub vpn_hint: bool,
}

fn emit_progress(
    app: &AppHandle,
    app_id: &str,
    stage: &str,
    percent: Option<u8>,
    message: &str,
    error: Option<String>,
    vpn_hint: bool,
) {
    let _ = app.emit(
        "app-action-progress",
        AppActionProgress {
            app_id: app_id.to_string(),
            stage: stage.to_string(),
            percent,
            message: message.to_string(),
            error,
            vpn_hint,
        },
    );
}

fn is_network_blocked_error(msg: &str) -> bool {
    let lower = msg.to_lowercase();
    lower.contains("timed out")
        || lower.contains("timeout")
        || lower.contains("connect")
        || lower.contains("dns")
        || lower.contains("tls")
        || lower.contains("ssl")
        || lower.contains("reset")
        || lower.contains("0x80190")
        || lower.contains("0x80072")
        || lower.contains("failed to download")
        || lower.contains("could not resolve")
}

static CACHED_CATALOG: std::sync::OnceLock<tokio::sync::Mutex<Option<(Instant, CatalogPayload)>>> =
    std::sync::OnceLock::new();

async fn load_catalog_internal() -> CatalogPayload {
    let cache = CACHED_CATALOG.get_or_init(|| tokio::sync::Mutex::new(None));
    {
        let guard = cache.lock().await;
        if let Some((fetched_at, payload)) = guard.as_ref() {
            if fetched_at.elapsed() < Duration::from_secs(600) {
                return payload.clone();
            }
        }
    }

    if let Ok(client) = reqwest::Client::builder()
        .timeout(Duration::from_secs(4))
        .user_agent("RoyPC/1.0")
        .build()
    {
        if let Ok(resp) = client.get(REMOTE_CATALOG_URL).send().await {
            if resp.status().is_success() {
                if let Ok(parsed) = resp.json::<CatalogPayload>().await {
                    if !parsed.apps.is_empty() {
                        let mut guard = cache.lock().await;
                        *guard = Some((Instant::now(), parsed.clone()));
                        return parsed;
                    }
                }
            }
        }
    }
    let fallback = serde_json::from_str::<CatalogPayload>(EMBEDDED_CATALOG).unwrap_or(CatalogPayload {
        version: 1,
        updated_at: "2026-12-16".to_string(),
        apps: Vec::new(),
    });
    let mut guard = cache.lock().await;
    if let Some((_, prev)) = guard.as_ref() {
        return prev.clone();
    }
    *guard = Some((Instant::now(), fallback.clone()));
    fallback
}

#[tauri::command]
pub async fn get_catalog() -> CatalogPayload {
    load_catalog_internal().await
}

fn scan_registry_installed() -> Vec<(String, Option<String>)> {
    let mut found = Vec::new();
    let paths = [
        (
            HKEY_LOCAL_MACHINE,
            r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall",
        ),
        (
            HKEY_LOCAL_MACHINE,
            r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall",
        ),
        (
            HKEY_CURRENT_USER,
            r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall",
        ),
    ];

    for (root, path) in paths {
        if let Ok(key) = RegKey::predef(root).open_subkey_with_flags(path, KEY_READ) {
            for sub_name in key.enum_keys().flatten() {
                if let Ok(sub) = key.open_subkey_with_flags(&sub_name, KEY_READ) {
                    if let Ok(display_name) = sub.get_value::<String, _>("DisplayName") {
                        let ver = sub
                            .get_value::<String, _>("DisplayVersion")
                            .ok()
                            .map(|v| v.trim().to_string())
                            .filter(|v| !v.is_empty());
                        found.push((display_name.trim().to_string(), ver));
                    }
                }
            }
        }
    }
    found
}

fn parse_winget_table(
    output: &str,
    known_ids: &HashMap<String, String>,
) -> Vec<(String, String, String, String)> {
    // Returns (name, canonical_id, version, available)
    let mut rows = Vec::new();
    let lines: Vec<&str> = output.lines().collect();
    let Some(idx) = lines.iter().position(|l| l.trim().starts_with("---")) else {
        return rows;
    };
    if idx == 0 {
        return rows;
    }
    for line in lines.iter().skip(idx + 1) {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let cols: Vec<&str> = trimmed.split_whitespace().collect();
        if cols.len() >= 3 {
            if let Some((id_pos, canonical)) = cols.iter().enumerate().find_map(|(i, c)| {
                known_ids
                    .get(&c.to_lowercase())
                    .map(|canon| (i, canon.clone()))
            }) {
                let name = cols[..id_pos].join(" ");
                let (ver, avail) = if matches!(cols.get(id_pos + 1).copied(), Some("<") | Some(">")) {
                    let v = format!(
                        "{} {}",
                        cols.get(id_pos + 1).copied().unwrap_or(""),
                        cols.get(id_pos + 2).copied().unwrap_or("")
                    )
                    .trim()
                    .to_string();
                    let a = cols.get(id_pos + 3).copied().unwrap_or("").to_string();
                    (v, a)
                } else {
                    let v = cols.get(id_pos + 1).copied().unwrap_or("").to_string();
                    let a = cols.get(id_pos + 2).copied().unwrap_or("").to_string();
                    (v, a)
                };
                rows.push((name, canonical, ver, avail));
            }
        }
    }
    rows
}

fn matches_detect_name(reg_name: &str, pattern: &str) -> bool {
    let hay = reg_name.trim().to_lowercase();
    let pat = pattern.trim().to_lowercase();
    if pat.is_empty() {
        return false;
    }
    for noise in ["redistributable", "runtime", "sdk", "driver"] {
        if hay.contains(noise) && !pat.contains(noise) {
            return false;
        }
    }
    if hay == pat {
        return true;
    }
    if pat.chars().count() <= 4 {
        return hay.starts_with(&format!("{pat} "))
            || hay.starts_with(&format!("{pat}-"))
            || hay.starts_with(&format!("{pat}("));
    }
    let bytes = hay.as_bytes();
    let pat_len = pat.len();
    let mut start = 0;
    while let Some(pos) = hay[start..].find(&pat) {
        let abs = start + pos;
        let left_ok = abs == 0 || !bytes[abs - 1].is_ascii_alphanumeric();
        let right_idx = abs + pat_len;
        let right_ok = right_idx >= bytes.len() || !bytes[right_idx].is_ascii_alphanumeric();
        if left_ok && right_ok {
            return true;
        }
        let step = hay[abs..]
            .chars()
            .next()
            .map(|c| c.len_utf8())
            .unwrap_or(1);
        start = abs + step;
    }
    false
}

fn normalize_semver(raw: &str) -> Option<semver::Version> {
    let cleaned = raw
        .trim()
        .trim_start_matches('<')
        .trim()
        .trim_start_matches("desktop-")
        .trim_start_matches('v')
        .split([' ', '(', '-', '+'])
        .next()
        .unwrap_or("");
    if let Ok(v) = semver::Version::parse(cleaned) {
        return Some(v);
    }
    let parts: Vec<&str> = cleaned.split('.').collect();
    if parts.len() == 2 {
        return semver::Version::parse(&format!("{}.{}.0", parts[0], parts[1])).ok();
    }
    if parts.len() >= 4 {
        return semver::Version::parse(&format!("{}.{}.{}", parts[0], parts[1], parts[2])).ok();
    }
    None
}

async fn fetch_github_latest_tag(repo: &str, tag_prefix: Option<&str>) -> Option<String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(3))
        .user_agent("RoyPC/1.1")
        .build()
        .ok()?;
    let url = if tag_prefix.is_some() {
        format!("https://api.github.com/repos/{repo}/releases")
    } else {
        format!("https://api.github.com/repos/{repo}/releases/latest")
    };
    let resp = client.get(&url).send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    if let Some(prefix) = tag_prefix {
        let list: Vec<GhRelease> = resp.json().await.ok()?;
        list.into_iter()
            .find(|r| r.tag_name.starts_with(prefix))
            .map(|r| r.tag_name)
    } else {
        let rel: GhRelease = resp.json().await.ok()?;
        Some(rel.tag_name)
    }
}

fn run_winget_capture(args: &[&str], timeout_secs: u64) -> String {
    let Ok(mut child) = silent_command("winget")
        .args(args)
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
    else {
        return String::new();
    };
    let stdout = child.stdout.take();
    let reader = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(mut out) = stdout {
            let _ = out.read_to_end(&mut buf);
        }
        String::from_utf8_lossy(&buf).to_string()
    });
    let deadline = Instant::now() + Duration::from_secs(timeout_secs);
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) => {
                if Instant::now() >= deadline {
                    kill_process_tree(child.id());
                    let _ = child.kill();
                    let _ = child.wait();
                    break;
                }
                std::thread::sleep(Duration::from_millis(120));
            }
            Err(_) => break,
        }
    }
    reader.join().unwrap_or_default()
}

#[tauri::command]
pub async fn scan_installed_and_updates() -> Vec<AppStatusInfo> {
    let catalog = load_catalog_internal().await;
    let known_winget_ids: HashMap<String, String> = catalog
        .apps
        .iter()
        .filter_map(|a| {
            a.winget_id
                .as_ref()
                .map(|w| (w.to_lowercase(), w.to_lowercase()))
        })
        .collect();

    let reg_entries = tokio::task::spawn_blocking(scan_registry_installed)
        .await
        .unwrap_or_default();

    let winget_list_out = tokio::task::spawn_blocking(|| {
        run_winget_capture(
            &["list", "--accept-source-agreements", "--disable-interactivity"],
            35,
        )
    })
    .await
    .unwrap_or_default();

    let winget_upgrade_out = tokio::task::spawn_blocking(|| {
        run_winget_capture(
            &["upgrade", "--accept-source-agreements", "--disable-interactivity"],
            35,
        )
    })
    .await
    .unwrap_or_default();

    let installed_winget = parse_winget_table(&winget_list_out, &known_winget_ids);
    let upgrade_winget = parse_winget_table(&winget_upgrade_out, &known_winget_ids);

    let mut upgrade_by_id: HashMap<String, (String, String)> = HashMap::new();
    for (_name, id, ver, avail) in &upgrade_winget {
        if !avail.is_empty() && avail != "winget" && avail != "msstore" {
            upgrade_by_id.insert(id.to_lowercase(), (ver.clone(), avail.clone()));
        }
    }

    let mut installed_by_id: HashMap<String, String> = HashMap::new();
    for (_name, id, ver, _avail) in &installed_winget {
        installed_by_id.insert(id.to_lowercase(), ver.clone());
    }

    let mut statuses: Vec<AppStatusInfo> = catalog
        .apps
        .iter()
        .map(|app| {
            let mut installed = false;
            let mut installed_version: Option<String> = None;
            let mut available_version: Option<String> = None;
            let mut has_update = false;

            if let Some(wid) = &app.winget_id {
                let key = wid.to_lowercase();
                if let Some(v) = installed_by_id.get(&key) {
                    installed = true;
                    if !v.is_empty() && v != "Unknown" {
                        installed_version = Some(v.clone());
                    }
                }
                if let Some((cur, avail)) = upgrade_by_id.get(&key) {
                    installed = true;
                    if installed_version.is_none() && !cur.is_empty() {
                        installed_version = Some(cur.clone());
                    }
                    available_version = Some(avail.clone());
                    has_update = true;
                }
            }

            if !installed {
                for (reg_name, reg_ver) in &reg_entries {
                    if app
                        .detect_names
                        .iter()
                        .any(|pat| matches_detect_name(reg_name, pat))
                    {
                        installed = true;
                        installed_version = reg_ver.clone();
                        break;
                    }
                }
            }

            AppStatusInfo {
                id: app.id.clone(),
                installed,
                installed_version,
                available_version,
                has_update,
            }
        })
        .collect();

    // Also check GitHub Release updates for installed github_release apps (Happ, INCY)
    let gh_checks: Vec<_> = catalog
        .apps
        .iter()
        .enumerate()
        .filter_map(|(idx, app)| {
            if app.install_type == "github_release" && statuses[idx].installed {
                if let Some(repo) = &app.github_repo {
                    let repo = repo.clone();
                    let prefix = app.tag_prefix.clone();
                    return Some(async move {
                        (idx, fetch_github_latest_tag(&repo, prefix.as_deref()).await)
                    });
                }
            }
            None
        })
        .collect();

    let gh_results = futures_util::future::join_all(gh_checks).await;
    for (idx, maybe_tag) in gh_results {
        if let Some(tag) = maybe_tag {
            let clean_tag = tag
                .trim_start_matches("desktop-")
                .trim_start_matches('v')
                .to_string();
            if let (Some(cur_str), Some(latest_v)) = (
                statuses[idx].installed_version.as_deref(),
                normalize_semver(&tag),
            ) {
                if let Some(cur_v) = normalize_semver(cur_str) {
                    if latest_v > cur_v {
                        statuses[idx].has_update = true;
                        statuses[idx].available_version = Some(clean_tag);
                    }
                }
            }
        }
    }

    statuses
}

async fn download_file_with_progress(
    app: &AppHandle,
    app_id: &str,
    url: &str,
    filename_hint: &str,
) -> Result<PathBuf, (String, bool)> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(120))
        .user_agent("RoyPC/1.0")
        .build()
        .map_err(|e| (format!("Ошибка сети: {e}"), false))?;

    let resp = client.get(url).send().await.map_err(|e| {
        let msg = e.to_string();
        let vpn = is_network_blocked_error(&msg);
        (
            if vpn {
                "Не удалось подключиться к серверу загрузки — возможно, нужен VPN.".to_string()
            } else {
                format!("Ошибка загрузки: {msg}")
            },
            vpn,
        )
    })?;

    if !resp.status().is_success() {
        return Err((
            format!("Сервер вернул ошибку ({})", resp.status().as_u16()),
            false,
        ));
    }

    let safe_name: String = filename_hint
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("installer.exe")
        .chars()
        .map(|c| {
            if matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') {
                '_'
            } else {
                c
            }
        })
        .collect();
    let safe_name = if safe_name.trim().is_empty() {
        "installer.exe".to_string()
    } else {
        safe_name
    };
    let total = resp.content_length();
    let dest = std::env::temp_dir().join("RoyPC_Downloads").join(&safe_name);
    if let Some(parent) = dest.parent() {
        let _ = std::fs::create_dir_all(parent);
    }

    let mut file = std::fs::File::create(&dest)
        .map_err(|e| (format!("Не удалось создать временный файл: {e}"), false))?;

    let mut stream = resp.bytes_stream();
    let mut downloaded: u64 = 0;
    let mut last_pct: u8 = 0;

    while let Some(chunk) = stream.next().await {
        if CANCEL_REQUESTED.load(Ordering::SeqCst) {
            drop(file);
            let _ = std::fs::remove_file(&dest);
            return Err(("Операция отменена.".to_string(), false));
        }
        let bytes = match chunk {
            Ok(b) => b,
            Err(e) => {
                drop(file);
                let _ = std::fs::remove_file(&dest);
                let msg = e.to_string();
                let vpn = is_network_blocked_error(&msg);
                return Err((
                    if vpn {
                        "Соединение прервалось при загрузке — возможно, нужен VPN.".to_string()
                    } else {
                        format!("Ошибка при скачивании: {msg}")
                    },
                    vpn,
                ));
            }
        };
        if let Err(e) = file.write_all(&bytes) {
            drop(file);
            let _ = std::fs::remove_file(&dest);
            return Err((format!("Ошибка записи файла: {e}"), false));
        }
        downloaded += bytes.len() as u64;
        if let Some(t) = total {
            if t > 0 {
                let pct = ((downloaded * 75) / t).min(75) as u8 + 10;
                if pct >= last_pct + 4 {
                    last_pct = pct;
                    emit_progress(
                        app,
                        app_id,
                        "downloading",
                        Some(pct),
                        &format!("Скачивание... {pct}%"),
                        None,
                        false,
                    );
                }
            }
        }
    }

    drop(file);
    Ok(dest)
}

#[derive(Deserialize)]
struct GhRelease {
    tag_name: String,
    assets: Vec<GhAsset>,
}

#[derive(Deserialize)]
struct GhAsset {
    name: String,
    browser_download_url: String,
}

async fn resolve_github_asset(
    repo: &str,
    tag_prefix: Option<&str>,
    asset_pattern: &str,
) -> Result<(String, String), (String, bool)> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(12))
        .user_agent("RoyPC/1.0")
        .build()
        .map_err(|e| (format!("Ошибка сети: {e}"), false))?;

    let url = if tag_prefix.is_some() {
        format!("https://api.github.com/repos/{repo}/releases")
    } else {
        format!("https://api.github.com/repos/{repo}/releases/latest")
    };

    let resp = client.get(&url).send().await.map_err(|e| {
        let msg = e.to_string();
        let vpn = is_network_blocked_error(&msg);
        (
            if vpn {
                "Не удалось связаться с сервером загрузки — возможно, нужен VPN.".to_string()
            } else {
                format!("Ошибка запроса: {msg}")
            },
            vpn,
        )
    })?;

    if !resp.status().is_success() {
        return Err((
            format!("Не удалось получить файл с сервера ({})", resp.status().as_u16()),
            false,
        ));
    }

    let release: GhRelease = if let Some(prefix) = tag_prefix {
        let list: Vec<GhRelease> = resp
            .json()
            .await
            .map_err(|e| (format!("Ошибка чтения ответа: {e}"), false))?;
        list.into_iter()
            .find(|r| r.tag_name.starts_with(prefix))
            .ok_or_else(|| ("Подходящий релиз не найден.".to_string(), false))?
    } else {
        resp.json()
            .await
            .map_err(|e| (format!("Ошибка чтения ответа: {e}"), false))?
    };

    let asset = release
        .assets
        .into_iter()
        .find(|a| a.name.eq_ignore_ascii_case(asset_pattern) || a.name.contains(asset_pattern))
        .ok_or_else(|| ("Установщик для Windows не найден в релизе.".to_string(), false))?;

    Ok((asset.browser_download_url, asset.name))
}

fn parse_winget_percent(line: &str) -> Option<u8> {
    let pct_pos = line.find('%')?;
    let prefix = line[..pct_pos].trim_end();
    let digits: String = prefix
        .chars()
        .rev()
        .take_while(|c| c.is_ascii_digit())
        .collect::<String>()
        .chars()
        .rev()
        .collect();
    digits.parse::<u8>().ok().map(|v| v.min(100))
}

async fn run_winget_action(
    app: &AppHandle,
    app_id: &str,
    winget_id: &str,
    action: &str,
) -> Result<(), String> {
    let verb = match action {
        "upgrade" => "Обновление",
        "uninstall" => "Удаление",
        _ => "Установка",
    };

    CANCEL_REQUESTED.store(false, Ordering::SeqCst);

    emit_progress(
        app,
        app_id,
        "working",
        Some(10),
        &format!("Подготовка ({})...", verb.to_lowercase()),
        None,
        false,
    );

    let wid = winget_id.to_string();
    let act = action.to_string();
    let app_clone = app.clone();
    let app_id_clone = app_id.to_string();

    let result = tokio::task::spawn_blocking(move || -> Result<(), (String, bool)> {
        let mut args = vec![
            act.as_str(),
            "--id",
            wid.as_str(),
            "--exact",
            "--silent",
            "--disable-interactivity",
        ];
        if act != "uninstall" {
            args.push("--accept-package-agreements");
            args.push("--accept-source-agreements");
        }

        let mut child = silent_command("winget")
            .args(&args)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| (format!("Не удалось запустить системный установщик: {e}"), false))?;

        let pid = child.id();
        if let Ok(mut guard) = ACTIVE_CHILD_PID.lock() {
            *guard = Some(pid);
        }

        let stdout = child.stdout.take();
        let stderr = child.stderr.take();

        let (tx, rx) = std::sync::mpsc::channel::<String>();
        let tx_err = tx.clone();

        let stdout_handle = std::thread::spawn(move || {
            let mut acc = String::new();
            if let Some(mut out) = stdout {
                let mut buf = [0u8; 512];
                let mut line_buf = Vec::new();
                while let Ok(n) = out.read(&mut buf) {
                    if n == 0 {
                        break;
                    }
                    for &b in &buf[..n] {
                        if b == b'\r' || b == b'\n' {
                            if !line_buf.is_empty() {
                                let s = String::from_utf8_lossy(&line_buf).trim().to_string();
                                line_buf.clear();
                                if !s.is_empty() {
                                    acc.push_str(&s);
                                    acc.push('\n');
                                    let _ = tx.send(s);
                                }
                            }
                        } else {
                            line_buf.push(b);
                        }
                    }
                }
            }
            acc
        });

        let stderr_handle = std::thread::spawn(move || {
            let mut acc = String::new();
            if let Some(mut err) = stderr {
                let mut buf = String::new();
                let _ = err.read_to_string(&mut buf);
                for line in buf.lines() {
                    let s = line.trim().to_string();
                    if !s.is_empty() {
                        acc.push_str(&s);
                        acc.push('\n');
                        let _ = tx_err.send(s);
                    }
                }
            }
            acc
        });

        let start = Instant::now();
        let mut last_pct: u8 = 12;
        let mut last_stage = "working";
        let mut timed_out = false;

        let mut cancelled = false;

        loop {
            if CANCEL_REQUESTED.load(Ordering::SeqCst) {
                cancelled = true;
                kill_process_tree(pid);
                let _ = child.kill();
                break;
            }
            if start.elapsed() > Duration::from_secs(600) {
                timed_out = true;
                kill_process_tree(pid);
                let _ = child.kill();
                break;
            }

            while let Ok(line) = rx.try_recv() {
                let lower = line.to_lowercase();
                if let Some(raw_pct) = parse_winget_percent(&line) {
                    let mapped = 15 + ((raw_pct as u16 * 60) / 100) as u8;
                    if mapped > last_pct {
                        last_pct = mapped;
                        last_stage = "downloading";
                        emit_progress(
                            &app_clone,
                            &app_id_clone,
                            "downloading",
                            Some(last_pct),
                            &format!("Скачивание... {raw_pct}%"),
                            None,
                            false,
                        );
                    }
                } else if lower.contains("скачиван") || lower.contains("downloading") {
                    last_pct = last_pct.max(22);
                    last_stage = "downloading";
                    emit_progress(
                        &app_clone,
                        &app_id_clone,
                        "downloading",
                        Some(last_pct),
                        "Скачивание установщика...",
                        None,
                        false,
                    );
                } else if lower.contains("проверк")
                    || lower.contains("verif")
                    || lower.contains("hash")
                {
                    last_pct = last_pct.max(78);
                    last_stage = "working";
                    emit_progress(
                        &app_clone,
                        &app_id_clone,
                        "working",
                        Some(last_pct),
                        "Проверка файла...",
                        None,
                        false,
                    );
                } else if lower.contains("установк")
                    || lower.contains("starting package install")
                    || lower.contains("installing")
                {
                    last_pct = last_pct.max(86);
                    last_stage = "installing";
                    emit_progress(
                        &app_clone,
                        &app_id_clone,
                        "installing",
                        Some(last_pct),
                        "Установка... (если мигает окно UAC — подтвердите)",
                        None,
                        false,
                    );
                } else if lower.contains("удален") || lower.contains("uninstall") {
                    last_pct = last_pct.max(60);
                    last_stage = "working";
                    emit_progress(
                        &app_clone,
                        &app_id_clone,
                        "working",
                        Some(last_pct),
                        "Удаление программы...",
                        None,
                        false,
                    );
                } else if last_stage == "downloading" && (lower.contains("mb") || lower.contains("kb") || lower.contains("мб")) {
                    last_pct = (last_pct + 2).min(74);
                    emit_progress(
                        &app_clone,
                        &app_id_clone,
                        "downloading",
                        Some(last_pct),
                        "Скачивание установщика...",
                        None,
                        false,
                    );
                }
            }

            match child.try_wait() {
                Ok(Some(_)) => break,
                Ok(None) => std::thread::sleep(Duration::from_millis(180)),
                Err(_) => break,
            }
        }

        if let Ok(mut guard) = ACTIVE_CHILD_PID.lock() {
            if *guard == Some(pid) {
                *guard = None;
            }
        }

        if cancelled {
            let _ = child.try_wait();
            return Err(("Операция отменена.".to_string(), false));
        }
        if timed_out {
            let _ = child.try_wait();
            return Err((
                "Время ожидания истекло (10 мин). Попробуйте повторить позже.".to_string(),
                false,
            ));
        }

        let status = child.wait();
        let out_str = stdout_handle.join().unwrap_or_default();
        let err_str = stderr_handle.join().unwrap_or_default();

        match status {
            Ok(st) if st.success() => Ok(()),
            _ => {
                let combined = format!("{out_str}\n{err_str}");
                let lower = combined.to_lowercase();
                if act != "uninstall"
                    && (lower.contains("no applicable update found")
                        || lower.contains("no newer package versions")
                        || lower.contains("already installed")
                        || lower.contains("уже установлен")
                        || lower.contains("более новая версия")
                        || lower.contains("обновления не найдены"))
                {
                    return Ok(());
                }
                let vpn = is_network_blocked_error(&combined);
                let friendly = if vpn {
                    "Не удалось подключиться к серверу загрузки — возможно, нужен VPN.".to_string()
                } else {
                    format!("{verb} не завершилось. Попробуйте ещё раз или закройте программу перед действием.")
                };
                Err((friendly, vpn))
            }
        }
    })
    .await
    .map_err(|e| format!("Внутренняя ошибка: {e}"))?;

    match result {
        Ok(()) => {
            emit_progress(app, app_id, "done", Some(100), "Готово!", None, false);
            Ok(())
        }
        Err((msg, vpn)) => {
            emit_progress(app, app_id, "error", None, &msg, Some(msg.clone()), vpn);
            Err(msg)
        }
    }
}

#[tauri::command]
pub async fn install_app(app: AppHandle, app_id: String) -> Result<(), String> {
    let catalog = load_catalog_internal().await;
    let item = catalog
        .apps
        .into_iter()
        .find(|a| a.id == app_id)
        .ok_or_else(|| "Программа не найдена в каталоге.".to_string())?;

    if item.install_type == "winget" {
        if let Some(wid) = item.winget_id {
            return run_winget_action(&app, &item.id, &wid, "install").await;
        }
    }

    CANCEL_REQUESTED.store(false, Ordering::SeqCst);

    emit_progress(
        &app,
        &item.id,
        "downloading",
        Some(8),
        "Подготовка загрузки...",
        None,
        false,
    );

    let (url, fname) = if item.install_type == "github_release" {
        let repo = item
            .github_repo
            .as_deref()
            .ok_or_else(|| "Не указан источник загрузки.".to_string())?;
        let pattern = item.asset_pattern.as_deref().unwrap_or(".exe");
        match resolve_github_asset(repo, item.tag_prefix.as_deref(), pattern).await {
            Ok(res) => res,
            Err((msg, vpn)) => {
                emit_progress(&app, &item.id, "error", None, &msg, Some(msg.clone()), vpn);
                return Err(msg);
            }
        }
    } else {
        let dl = item
            .download_url
            .clone()
            .ok_or_else(|| "Не указана ссылка на скачивание.".to_string())?;
        (dl, format!("{}-setup.exe", item.id))
    };

    let file_path = match download_file_with_progress(&app, &item.id, &url, &fname).await {
        Ok(p) => p,
        Err((msg, vpn)) => {
            emit_progress(&app, &item.id, "error", None, &msg, Some(msg.clone()), vpn);
            return Err(msg);
        }
    };

    emit_progress(
        &app,
        &item.id,
        "installing",
        Some(90),
        "Запуск установщика...",
        None,
        false,
    );

    let app_id_dir = item.id.clone();
    let installer_path = tokio::task::spawn_blocking(move || -> Result<PathBuf, String> {
        use std::io::Read;
        let mut header = [0u8; 4];
        let mut valid_magic = false;
        if let Ok(mut f) = std::fs::File::open(&file_path) {
            if let Ok(n) = f.read(&mut header) {
                if n >= 2 && &header[..2] == b"PK" {
                    let extract_dir = std::env::temp_dir()
                        .join("RoyPC_Downloads")
                        .join(&app_id_dir);
                    let _ = std::fs::remove_dir_all(&extract_dir);
                    let _ = std::fs::create_dir_all(&extract_dir);
                    let file = std::fs::File::open(&file_path)
                        .map_err(|e| format!("Не удалось открыть архив: {e}"))?;
                    let mut archive = zip::ZipArchive::new(file)
                        .map_err(|e| format!("Не удалось распаковать архив: {e}"))?;
                    let mut exe_candidates: Vec<PathBuf> = Vec::new();
                    for i in 0..archive.len() {
                        let mut entry = archive
                            .by_index(i)
                            .map_err(|e| format!("Ошибка чтения архива: {e}"))?;
                        let Some(enclosed) = entry.enclosed_name() else {
                            continue;
                        };
                        let out_path = extract_dir.join(enclosed);
                        if entry.is_dir() {
                            let _ = std::fs::create_dir_all(&out_path);
                        } else {
                            if let Some(p) = out_path.parent() {
                                let _ = std::fs::create_dir_all(p);
                            }
                            let mut outfile = std::fs::File::create(&out_path)
                                .map_err(|e| format!("Ошибка распаковки файла: {e}"))?;
                            std::io::copy(&mut entry, &mut outfile)
                                .map_err(|e| format!("Ошибка копирования файла: {e}"))?;
                            if out_path
                                .extension()
                                .and_then(|e| e.to_str())
                                .map(|e| e.eq_ignore_ascii_case("exe"))
                                .unwrap_or(false)
                            {
                                exe_candidates.push(out_path);
                            }
                        }
                    }
                    exe_candidates.sort_by_key(|p| {
                        let name = p
                            .file_name()
                            .and_then(|n| n.to_str())
                            .unwrap_or("")
                            .to_lowercase();
                        let prio = if name.contains("setup") || name.contains("install") {
                            0usize
                        } else if name.contains("unins") || name.contains("crash") || name.contains("update") {
                            2usize
                        } else {
                            1usize
                        };
                        (prio, p.components().count())
                    });
                    return exe_candidates.into_iter().next().ok_or_else(|| {
                        "В скачанном архиве не найден установщик (.exe).".to_string()
                    });
                } else if (n >= 2 && &header[..2] == b"MZ")
                    || (n == 4 && header == [0xD0, 0xCF, 0x11, 0xE0])
                {
                    valid_magic = true;
                }
            }
        }
        if !valid_magic {
            return Err("Скачанный файл повреждён или не является установщиком.".to_string());
        }
        Ok(file_path)
    })
    .await
    .map_err(|e| format!("Ошибка подготовки установщика: {e}"))??;

    let exec_res = tokio::task::spawn_blocking(move || -> Result<(), String> {
        #[cfg(windows)]
        {
            use windows::core::PCWSTR;
            use windows::Win32::Foundation::{CloseHandle, WAIT_OBJECT_0};
            use windows::Win32::System::Threading::{
                GetExitCodeProcess, TerminateProcess, WaitForSingleObject,
            };
            use windows::Win32::UI::Shell::{
                ShellExecuteExW, SEE_MASK_FLAG_NO_UI, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW,
            };
            use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

            let verb: Vec<u16> = "open\0".encode_utf16().collect();
            let file: Vec<u16> = installer_path
                .to_string_lossy()
                .encode_utf16()
                .chain(std::iter::once(0))
                .collect();
            let dir_vec: Option<Vec<u16>> = installer_path.parent().map(|p| {
                p.to_string_lossy()
                    .encode_utf16()
                    .chain(std::iter::once(0))
                    .collect()
            });

            let mut info = SHELLEXECUTEINFOW {
                cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
                fMask: SEE_MASK_NOCLOSEPROCESS | SEE_MASK_FLAG_NO_UI,
                lpVerb: PCWSTR(verb.as_ptr()),
                lpFile: PCWSTR(file.as_ptr()),
                lpDirectory: dir_vec
                    .as_ref()
                    .map(|v| PCWSTR(v.as_ptr()))
                    .unwrap_or(PCWSTR::null()),
                nShow: SW_SHOWNORMAL.0,
                ..Default::default()
            };

            if unsafe { ShellExecuteExW(&mut info) }.is_err() {
                return Err("Не удалось запустить установщик.".to_string());
            }

            if !info.hProcess.is_invalid() && !info.hProcess.0.is_null() {
                let start = Instant::now();
                loop {
                    if CANCEL_REQUESTED.load(Ordering::SeqCst) {
                        unsafe {
                            let _ = TerminateProcess(info.hProcess, 1);
                            let _ = CloseHandle(info.hProcess);
                        }
                        return Err("Операция отменена.".to_string());
                    }
                    if start.elapsed() > Duration::from_secs(600) {
                        unsafe {
                            let _ = CloseHandle(info.hProcess);
                        }
                        return Err("Время ожидания установщика истекло.".to_string());
                    }
                    let wait = unsafe { WaitForSingleObject(info.hProcess, 200) };
                    if wait == WAIT_OBJECT_0 {
                        let mut code = 0u32;
                        unsafe {
                            let _ = GetExitCodeProcess(info.hProcess, &mut code);
                            let _ = CloseHandle(info.hProcess);
                        }
                        return if code == 0 {
                            Ok(())
                        } else {
                            Err("Установщик завершился с ошибкой или был отменён.".to_string())
                        };
                    }
                }
            }
            Ok(())
        }
        #[cfg(not(windows))]
        {
            let st = std::process::Command::new(&installer_path)
                .status()
                .map_err(|e| format!("Не удалось запустить установщик: {e}"))?;
            if st.success() {
                Ok(())
            } else {
                Err("Установщик завершился с ошибкой или был отменён.".to_string())
            }
        }
    })
    .await
    .map_err(|e| format!("Ошибка запуска: {e}"))?;

    match exec_res {
        Ok(()) => {
            emit_progress(&app, &item.id, "done", Some(100), "Установлено!", None, false);
            Ok(())
        }
        Err(msg) => {
            emit_progress(&app, &item.id, "error", None, &msg, Some(msg.clone()), false);
            Err(msg)
        }
    }
}

#[tauri::command]
pub async fn update_app(app: AppHandle, app_id: String) -> Result<(), String> {
    let catalog = load_catalog_internal().await;
    let item = catalog
        .apps
        .into_iter()
        .find(|a| a.id == app_id)
        .ok_or_else(|| "Программа не найдена в каталоге.".to_string())?;

    if item.install_type == "winget" {
        if let Some(wid) = item.winget_id {
            return run_winget_action(&app, &item.id, &wid, "upgrade").await;
        }
    }
    install_app(app, app_id).await
}

#[tauri::command]
pub async fn update_all_apps(app: AppHandle, app_ids: Vec<String>) -> Result<u32, String> {
    let mut updated = 0u32;
    let unique: HashSet<String> = app_ids.into_iter().collect();
    for id in unique {
        if update_app(app.clone(), id).await.is_ok() {
            updated += 1;
        }
    }
    Ok(updated)
}

fn find_registry_uninstall_cmd(detect_names: &[String]) -> Option<String> {
    let paths = [
        (
            HKEY_LOCAL_MACHINE,
            r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall",
        ),
        (
            HKEY_LOCAL_MACHINE,
            r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall",
        ),
        (
            HKEY_CURRENT_USER,
            r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall",
        ),
    ];
    for (root, path) in paths {
        if let Ok(key) = RegKey::predef(root).open_subkey_with_flags(path, KEY_READ) {
            for sub_name in key.enum_keys().flatten() {
                if let Ok(sub) = key.open_subkey_with_flags(&sub_name, KEY_READ) {
                    if let Ok(display_name) = sub.get_value::<String, _>("DisplayName") {
                        if detect_names.iter().any(|p| matches_detect_name(&display_name, p)) {
                            if let Ok(quiet) = sub.get_value::<String, _>("QuietUninstallString") {
                                let q = quiet.trim().to_string();
                                if !q.is_empty() {
                                    return Some(q);
                                }
                            }
                            if let Ok(uninst) = sub.get_value::<String, _>("UninstallString") {
                                let u = uninst.trim().to_string();
                                if !u.is_empty() {
                                    return Some(u);
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    None
}

#[tauri::command]
pub async fn uninstall_app(app: AppHandle, app_id: String) -> Result<(), String> {
    let catalog = load_catalog_internal().await;
    let item = catalog
        .apps
        .into_iter()
        .find(|a| a.id == app_id)
        .ok_or_else(|| "Программа не найдена в каталоге.".to_string())?;

    if let Some(wid) = item.winget_id {
        return run_winget_action(&app, &item.id, &wid, "uninstall").await;
    }

    // Fallback: registry QuietUninstallString/UninstallString first, then cancellable winget uninstall
    CANCEL_REQUESTED.store(false, Ordering::SeqCst);
    emit_progress(
        &app,
        &item.id,
        "working",
        Some(40),
        "Удаление программы...",
        None,
        false,
    );
    let name = item.name.clone();
    let detect_names = item.detect_names.clone();
    let res = tokio::task::spawn_blocking(move || -> Result<(), String> {
        let reg_cmd = find_registry_uninstall_cmd(&detect_names);
        #[cfg(windows)]
        if let Some(cmd_str) = reg_cmd {
            use windows::core::PCWSTR;
            use windows::Win32::Foundation::{CloseHandle, WAIT_OBJECT_0};
            use windows::Win32::System::Threading::{
                GetExitCodeProcess, TerminateProcess, WaitForSingleObject,
            };
            use windows::Win32::UI::Shell::{
                ShellExecuteExW, SEE_MASK_FLAG_NO_UI, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW,
            };
            use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

            let (exe_str, args_opt) = crate::games::split_command_line(&cmd_str);
            let verb: Vec<u16> = "open\0".encode_utf16().collect();
            let file: Vec<u16> = exe_str.encode_utf16().chain(std::iter::once(0)).collect();
            let params_vec: Option<Vec<u16>> = args_opt.map(|a| {
                a.encode_utf16().chain(std::iter::once(0)).collect()
            });
            let dir_vec: Option<Vec<u16>> = std::path::Path::new(exe_str).parent().map(|p| {
                p.to_string_lossy()
                    .encode_utf16()
                    .chain(std::iter::once(0))
                    .collect()
            });

            let mut info = SHELLEXECUTEINFOW {
                cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
                fMask: SEE_MASK_NOCLOSEPROCESS | SEE_MASK_FLAG_NO_UI,
                lpVerb: PCWSTR(verb.as_ptr()),
                lpFile: PCWSTR(file.as_ptr()),
                lpParameters: params_vec
                    .as_ref()
                    .map(|v| PCWSTR(v.as_ptr()))
                    .unwrap_or(PCWSTR::null()),
                lpDirectory: dir_vec
                    .as_ref()
                    .map(|v| PCWSTR(v.as_ptr()))
                    .unwrap_or(PCWSTR::null()),
                nShow: SW_SHOWNORMAL.0,
                ..Default::default()
            };

            if unsafe { ShellExecuteExW(&mut info) }.is_err() {
                return Err("Не удалось запустить удаление программы.".to_string());
            }

            if !info.hProcess.is_invalid() && !info.hProcess.0.is_null() {
                let start = Instant::now();
                loop {
                    if CANCEL_REQUESTED.load(Ordering::SeqCst) {
                        unsafe {
                            let _ = TerminateProcess(info.hProcess, 1);
                            let _ = CloseHandle(info.hProcess);
                        }
                        return Err("Операция отменена.".to_string());
                    }
                    if start.elapsed() > Duration::from_secs(300) {
                        unsafe {
                            let _ = CloseHandle(info.hProcess);
                        }
                        return Err("Время ожидания удаления истекло.".to_string());
                    }
                    let wait = unsafe { WaitForSingleObject(info.hProcess, 200) };
                    if wait == WAIT_OBJECT_0 {
                        let mut code = 0u32;
                        unsafe {
                            let _ = GetExitCodeProcess(info.hProcess, &mut code);
                            let _ = CloseHandle(info.hProcess);
                        }
                        return if code == 0 {
                            Ok(())
                        } else {
                            Err("Откройте «Параметры Windows → Приложения» для завершения удаления этой программы.".to_string())
                        };
                    }
                }
            }
            return Ok(());
        }

        let mut child = silent_command("winget")
            .args([
                "uninstall",
                "--name",
                &name,
                "--silent",
                "--disable-interactivity",
            ])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("Не удалось запустить удаление: {e}"))?;

        let pid = child.id();
        if let Ok(mut guard) = ACTIVE_CHILD_PID.lock() {
            *guard = Some(pid);
        }

        let start = Instant::now();
        let mut cancelled = false;
        let mut timed_out = false;
        let mut exited_ok = false;

        loop {
            if CANCEL_REQUESTED.load(Ordering::SeqCst) {
                cancelled = true;
                kill_process_tree(pid);
                let _ = child.kill();
                break;
            }
            if start.elapsed() > Duration::from_secs(300) {
                timed_out = true;
                kill_process_tree(pid);
                let _ = child.kill();
                break;
            }
            match child.try_wait() {
                Ok(Some(st)) => {
                    exited_ok = st.success();
                    break;
                }
                Ok(None) => std::thread::sleep(Duration::from_millis(180)),
                Err(_) => break,
            }
        }

        if let Ok(mut guard) = ACTIVE_CHILD_PID.lock() {
            if *guard == Some(pid) {
                *guard = None;
            }
        }

        if cancelled {
            let _ = child.try_wait();
            return Err("Операция отменена.".to_string());
        }
        if timed_out {
            let _ = child.try_wait();
            return Err("Время ожидания удаления истекло.".to_string());
        }
        if exited_ok {
            Ok(())
        } else {
            Err("Откройте «Параметры Windows → Приложения» для завершения удаления этой программы.".to_string())
        }
    })
    .await
    .map_err(|e| format!("Ошибка: {e}"))?;

    match res {
        Ok(()) => {
            emit_progress(&app, &item.id, "done", Some(100), "Удалено!", None, false);
            Ok(())
        }
        Err(msg) => {
            emit_progress(&app, &item.id, "error", None, &msg, Some(msg.clone()), false);
            Err(msg)
        }
    }
}

#[tauri::command]
pub fn open_downloads_folder() -> Result<(), String> {
    let dir = std::env::temp_dir().join("RoyPC_Downloads");
    let _ = std::fs::create_dir_all(&dir);
    std::process::Command::new("explorer")
        .arg(&dir)
        .spawn()
        .map_err(|e| format!("Не удалось открыть папку загрузок: {e}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_detect_name_handles_cyrillic_non_boundary_without_panic() {
        assert!(!matches_detect_name("Яндекс БраузерBeta", "Яндекс Браузер"));
        assert!(matches_detect_name("Яндекс Браузер (64-bit)", "Яндекс Браузер"));
    }

    #[test]
    fn parse_winget_table_handles_lt_version_prefix() {
        let sample = "\
Имя                      ИД              Версия     Доступно   Источник
------------------------------------------------------------------------
Happ - Proxy Utility     Happ.Happ       < 4.5.2    4.8.17     winget
Google Chrome            Google.Chrome   159.0.1    159.0.2    winget
";
        let mut known = HashMap::new();
        known.insert("happ.happ".to_string(), "happ.happ".to_string());
        known.insert("google.chrome".to_string(), "google.chrome".to_string());
        let rows = parse_winget_table(sample, &known);
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].1, "happ.happ");
        assert_eq!(rows[0].2, "< 4.5.2");
        assert_eq!(rows[0].3, "4.8.17");
        assert_eq!(rows[1].2, "159.0.1");
        assert_eq!(rows[1].3, "159.0.2");
    }

    #[test]
    fn normalize_semver_handles_parens_and_four_parts() {
        assert_eq!(
            normalize_semver("1.2.3 (610)"),
            Some(semver::Version::new(1, 2, 3))
        );
        assert_eq!(
            normalize_semver("10.4.2.99"),
            Some(semver::Version::new(10, 4, 2))
        );
        assert_eq!(
            normalize_semver("< 4.5.2"),
            Some(semver::Version::new(4, 5, 2))
        );
    }

    #[test]
    fn matches_detect_name_guards_short_and_redistributables() {
        assert!(!matches_detect_name("Microsoft Visual C++ 2022 Redistributable", "Visual"));
        assert!(!matches_detect_name("Adobe Acrobat Pro", "obs"));
        assert!(matches_detect_name("OBS Studio", "obs"));
        assert!(matches_detect_name("DirectX End-User Runtime", "DirectX End-User Runtime"));
    }
}
