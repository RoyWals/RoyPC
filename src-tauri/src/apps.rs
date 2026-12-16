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

#[tauri::command]
pub fn cancel_active_app_action() {
    CANCEL_REQUESTED.store(true, Ordering::SeqCst);
    if let Ok(mut guard) = ACTIVE_CHILD_PID.lock() {
        if let Some(pid) = guard.take() {
            let mut sys = sysinfo::System::new();
            sys.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
            if let Some(p) = sys.process(sysinfo::Pid::from_u32(pid)) {
                let _ = p.kill();
            }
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

async fn load_catalog_internal() -> CatalogPayload {
    if let Ok(client) = reqwest::Client::builder()
        .timeout(Duration::from_secs(4))
        .user_agent("RoyPC/1.0")
        .build()
    {
        if let Ok(resp) = client.get(REMOTE_CATALOG_URL).send().await {
            if resp.status().is_success() {
                if let Ok(parsed) = resp.json::<CatalogPayload>().await {
                    if !parsed.apps.is_empty() {
                        return parsed;
                    }
                }
            }
        }
    }
    serde_json::from_str::<CatalogPayload>(EMBEDDED_CATALOG).unwrap_or(CatalogPayload {
        version: 1,
        updated_at: "2026-12-16".to_string(),
        apps: Vec::new(),
    })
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
                        let ver = sub.get_value::<String, _>("DisplayVersion").ok();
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
                let ver = cols.get(id_pos + 1).copied().unwrap_or("").to_string();
                let avail = cols.get(id_pos + 2).copied().unwrap_or("").to_string();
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
    if hay == pat {
        return true;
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
        start = abs + 1;
    }
    false
}

fn normalize_semver(raw: &str) -> Option<semver::Version> {
    let cleaned = raw
        .trim()
        .trim_start_matches("desktop-")
        .trim_start_matches('v')
        .split(['-', '+'])
        .next()
        .unwrap_or("");
    if let Ok(v) = semver::Version::parse(cleaned) {
        return Some(v);
    }
    let parts: Vec<&str> = cleaned.split('.').collect();
    if parts.len() == 2 {
        return semver::Version::parse(&format!("{}.{}.0", parts[0], parts[1])).ok();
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
        silent_command("winget")
            .args(["list", "--accept-source-agreements", "--disable-interactivity"])
            .output()
            .ok()
            .map(|o| String::from_utf8_lossy(&o.stdout).to_string())
            .unwrap_or_default()
    })
    .await
    .unwrap_or_default();

    let winget_upgrade_out = tokio::task::spawn_blocking(|| {
        silent_command("winget")
            .args(["upgrade", "--accept-source-agreements", "--disable-interactivity"])
            .output()
            .ok()
            .map(|o| String::from_utf8_lossy(&o.stdout).to_string())
            .unwrap_or_default()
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

    let total = resp.content_length();
    let dest = std::env::temp_dir().join("RoyPC_Downloads").join(filename_hint);
    if let Some(parent) = dest.parent() {
        let _ = std::fs::create_dir_all(parent);
    }

    let mut file = std::fs::File::create(&dest)
        .map_err(|e| (format!("Не удалось создать временный файл: {e}"), false))?;

    let mut stream = resp.bytes_stream();
    let mut downloaded: u64 = 0;
    let mut last_pct: u8 = 0;

    while let Some(chunk) = stream.next().await {
        let bytes = chunk.map_err(|e| {
            let msg = e.to_string();
            let vpn = is_network_blocked_error(&msg);
            (
                if vpn {
                    "Соединение прервалось при загрузке — возможно, нужен VPN.".to_string()
                } else {
                    format!("Ошибка при скачивании: {msg}")
                },
                vpn,
            )
        })?;
        file.write_all(&bytes)
            .map_err(|e| (format!("Ошибка записи файла: {e}"), false))?;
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

        loop {
            if CANCEL_REQUESTED.load(Ordering::SeqCst) {
                let _ = child.kill();
                break;
            }
            if start.elapsed() > Duration::from_secs(600) {
                timed_out = true;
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

        let status = child.wait();
        let out_str = stdout_handle.join().unwrap_or_default();
        let err_str = stderr_handle.join().unwrap_or_default();

        if let Ok(mut guard) = ACTIVE_CHILD_PID.lock() {
            if *guard == Some(pid) {
                *guard = None;
            }
        }

        if CANCEL_REQUESTED.load(Ordering::SeqCst) {
            return Err(("Операция отменена.".to_string(), false));
        }
        if timed_out {
            return Err((
                "Время ожидания истекло (10 мин). Попробуйте повторить позже.".to_string(),
                false,
            ));
        }

        match status {
            Ok(st) if st.success() => Ok(()),
            _ => {
                let combined = format!("{out_str}\n{err_str}");
                let vpn = is_network_blocked_error(&combined);
                let friendly = if vpn {
                    "Не удалось подключиться к серверу загрузки — возможно, нужен VPN.".to_string()
                } else if combined.contains("No applicable update found") {
                    "Уже установлена актуальная версия.".to_string()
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
        let mut header = [0u8; 2];
        if let Ok(mut f) = std::fs::File::open(&file_path) {
            if f.read_exact(&mut header).is_ok() && &header == b"PK" {
                let extract_dir = std::env::temp_dir()
                    .join("RoyPC_Downloads")
                    .join(&app_id_dir);
                let _ = std::fs::create_dir_all(&extract_dir);
                let file = std::fs::File::open(&file_path)
                    .map_err(|e| format!("Не удалось открыть архив: {e}"))?;
                let mut archive = zip::ZipArchive::new(file)
                    .map_err(|e| format!("Не удалось распаковать архив: {e}"))?;
                let mut found_exe: Option<PathBuf> = None;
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
                            && found_exe.is_none()
                        {
                            found_exe = Some(out_path);
                        }
                    }
                }
                return found_exe.ok_or_else(|| {
                    "В скачанном архиве не найден установщик (.exe).".to_string()
                });
            }
        }
        Ok(file_path)
    })
    .await
    .map_err(|e| format!("Ошибка подготовки установщика: {e}"))??;

    let status = tokio::task::spawn_blocking(move || {
        std::process::Command::new(&installer_path).status()
    })
    .await
    .map_err(|e| format!("Ошибка запуска: {e}"))?
    .map_err(|e| format!("Не удалось запустить установщик: {e}"))?;

    if status.success() {
        emit_progress(&app, &item.id, "done", Some(100), "Установлено!", None, false);
        Ok(())
    } else {
        let msg = "Установщик завершился с ошибкой или был отменён.".to_string();
        emit_progress(&app, &item.id, "error", None, &msg, Some(msg.clone()), false);
        Err(msg)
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

    // Fallback: try winget uninstall by name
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
    let out = tokio::task::spawn_blocking(move || {
        silent_command("winget")
            .args([
                "uninstall",
                "--name",
                &name,
                "--silent",
                "--disable-interactivity",
            ])
            .output()
    })
    .await
    .map_err(|e| format!("Ошибка: {e}"))?
    .map_err(|e| format!("Не удалось запустить удаление: {e}"))?;

    if out.status.success() {
        emit_progress(&app, &item.id, "done", Some(100), "Удалено!", None, false);
        Ok(())
    } else {
        let msg = "Откройте «Параметры Windows → Приложения» для завершения удаления этой программы.".to_string();
        emit_progress(&app, &item.id, "error", None, &msg, Some(msg.clone()), false);
        Err(msg)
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
