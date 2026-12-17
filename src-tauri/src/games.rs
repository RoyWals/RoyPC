use once_cell::sync::Lazy;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};
use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ};
use winreg::RegKey;

use crate::settings::SettingsState;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameCollection {
    pub id: String,
    pub name: String,
    pub game_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomGameEntry {
    pub id: String,
    pub name: String,
    pub exe_path: String,
    pub cover_url: Option<String>,
    pub args: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RobloxPlaceEntry {
    pub id: String,
    pub name: String,
    pub place_id: String,
    pub cover_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MinecraftClient {
    pub id: String,
    pub name: String,
    pub exe_path: String,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct LibraryUserData {
    #[serde(default)]
    pub collections: Vec<GameCollection>,
    #[serde(default)]
    pub favorites: Vec<String>,
    #[serde(default)]
    pub custom_games: Vec<CustomGameEntry>,
    #[serde(default)]
    pub roblox_places: Vec<RobloxPlaceEntry>,
    #[serde(default)]
    pub custom_minecraft_clients: Vec<MinecraftClient>,
    #[serde(default)]
    pub default_minecraft_client_id: Option<String>,
    #[serde(default)]
    pub steam_profile_override: Option<String>,
    #[serde(default)]
    pub auto_game_mode_on_launch: bool,
    #[serde(default)]
    pub local_playtime_seconds: HashMap<String, u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GameItem {
    pub id: String,
    pub name: String,
    pub platform: String,
    pub installed: bool,
    pub cover_url: Option<String>,
    pub hero_url: Option<String>,
    pub size_bytes: Option<u64>,
    pub playtime_hours: Option<f32>,
    pub launch_target: String,
    pub install_target: Option<String>,
    pub uninstall_target: Option<String>,
    pub can_uninstall: bool,
    pub minecraft_clients: Vec<MinecraftClient>,
    pub default_minecraft_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GameLibraryResponse {
    pub games: Vec<GameItem>,
    pub user_data: LibraryUserData,
    pub steam_detected_id: Option<String>,
    pub steam_profile_private: bool,
}

static CACHED_LIBRARY: Lazy<Mutex<Option<GameLibraryResponse>>> =
    Lazy::new(|| Mutex::new(None));
static USER_DATA_LOCK: Lazy<Mutex<()>> = Lazy::new(|| Mutex::new(()));

fn library_path() -> PathBuf {
    let base = std::env::var("APPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|_| std::env::temp_dir());
    base.join("RoyPC").join("library.json")
}

fn load_user_data() -> LibraryUserData {
    let path = library_path();
    if let Ok(raw) = fs::read_to_string(&path) {
        if let Ok(parsed) = serde_json::from_str::<LibraryUserData>(&raw) {
            return parsed;
        }
    }
    LibraryUserData::default()
}

fn save_user_data_to_disk(data: &LibraryUserData) -> Result<(), String> {
    let path = library_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Не удалось создать папку: {e}"))?;
    }
    let json =
        serde_json::to_string_pretty(data).map_err(|e| format!("Ошибка сериализации: {e}"))?;
    let tmp_path = path.with_extension("json.tmp");
    if fs::write(&tmp_path, &json).is_ok() {
        if fs::rename(&tmp_path, &path).is_ok() {
            return Ok(());
        }
        let _ = fs::remove_file(&tmp_path);
    }
    fs::write(&path, json).map_err(|e| format!("Не удалось сохранить библиотеку: {e}"))?;
    Ok(())
}

fn extract_vdf_value(line: &str, key: &str) -> Option<String> {
    let trimmed = line.trim();
    let needle = format!("\"{}\"", key);
    if !trimmed.to_lowercase().starts_with(&needle.to_lowercase()) {
        return None;
    }
    let rest = trimmed[needle.len()..].trim();
    if !rest.starts_with('"') {
        return None;
    }
    let inner = &rest[1..];
    let end = inner.rfind('"')?;
    Some(inner[..end].replace("\\\\", "\\").replace("\\\"", "\""))
}

fn find_steam_root() -> Option<PathBuf> {
    if let Ok(hkcu) = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey_with_flags(r"Software\Valve\Steam", KEY_READ)
    {
        if let Ok(path_str) = hkcu.get_value::<String, _>("SteamPath") {
            let p = PathBuf::from(path_str.replace('/', "\\"));
            if p.exists() {
                return Some(p);
            }
        }
    }
    let default_p = PathBuf::from(r"C:\Program Files (x86)\Steam");
    if default_p.exists() {
        Some(default_p)
    } else {
        None
    }
}

fn detect_steam_id_from_vdf(steam_root: &Path) -> Option<String> {
    let vdf_path = steam_root.join("config").join("loginusers.vdf");
    let raw = fs::read_to_string(&vdf_path).ok()?;
    let mut current_id: Option<String> = None;
    let mut current_ts: u64 = 0;
    let mut first_id: Option<String> = None;
    let mut best_ts_id: Option<String> = None;
    let mut best_ts: u64 = 0;
    let mut is_most_recent = false;

    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with('"') && trimmed.ends_with('"') && !trimmed.contains('\t') {
            let candidate = trimmed.trim_matches('"');
            if candidate.len() == 17 && candidate.chars().all(|c| c.is_ascii_digit()) {
                if let Some(ref cid) = current_id {
                    if is_most_recent {
                        return Some(cid.clone());
                    }
                    if current_ts >= best_ts && current_ts > 0 {
                        best_ts = current_ts;
                        best_ts_id = Some(cid.clone());
                    }
                }
                if first_id.is_none() {
                    first_id = Some(candidate.to_string());
                }
                current_id = Some(candidate.to_string());
                current_ts = 0;
                is_most_recent = false;
            }
        } else if let Some(val) = extract_vdf_value(trimmed, "MostRecent") {
            if val == "1" {
                is_most_recent = true;
            }
        } else if let Some(val) = extract_vdf_value(trimmed, "Timestamp") {
            if let Ok(ts) = val.parse::<u64>() {
                current_ts = ts;
            }
        }
    }
    if let Some(ref cid) = current_id {
        if is_most_recent {
            return Some(cid.clone());
        }
        if current_ts >= best_ts && current_ts > 0 {
            best_ts_id = Some(cid.clone());
        }
    }
    best_ts_id.or(first_id)
}

fn scan_steam_installed(steam_root: &Path) -> Vec<GameItem> {
    let mut libs: Vec<PathBuf> = vec![steam_root.to_path_buf()];
    let lib_vdf = steam_root.join("steamapps").join("libraryfolders.vdf");
    if let Ok(raw) = fs::read_to_string(&lib_vdf) {
        for line in raw.lines() {
            if let Some(p_str) = extract_vdf_value(line, "path") {
                let pb = PathBuf::from(p_str);
                if pb.exists()
                    && !libs
                        .iter()
                        .any(|x| x.to_string_lossy().eq_ignore_ascii_case(&pb.to_string_lossy()))
                {
                    libs.push(pb);
                }
            }
        }
    }

    let mut games = Vec::new();
    let mut seen_appids = HashSet::new();

    for lib in libs {
        let steamapps = lib.join("steamapps");
        let Ok(entries) = fs::read_dir(&steamapps) else {
            continue;
        };
        for entry in entries.flatten() {
            let fname = entry.file_name().to_string_lossy().to_string();
            if !fname.starts_with("appmanifest_") || !fname.ends_with(".acf") {
                continue;
            }
            let Ok(content) = fs::read_to_string(entry.path()) else {
                continue;
            };
            let mut appid: Option<String> = None;
            let mut name: Option<String> = None;
            let mut size_bytes: Option<u64> = None;
            let mut state_flags: Option<u64> = None;
            for line in content.lines() {
                if appid.is_none() {
                    appid = extract_vdf_value(line, "appid");
                }
                if name.is_none() {
                    name = extract_vdf_value(line, "name");
                }
                if size_bytes.is_none() {
                    size_bytes =
                        extract_vdf_value(line, "SizeOnDisk").and_then(|s| s.parse::<u64>().ok());
                }
                if state_flags.is_none() {
                    state_flags =
                        extract_vdf_value(line, "StateFlags").and_then(|s| s.parse::<u64>().ok());
                }
            }

            if let Some(flags) = state_flags {
                if (flags & 4) == 0 {
                    continue;
                }
            }

            let (Some(aid), Some(gname)) = (appid, name) else {
                continue;
            };
            if aid == "228980"
                || gname.starts_with("Proton ")
                || gname.starts_with("Steam Linux Runtime")
                || gname.contains("Redistributable")
            {
                continue;
            }
            if !seen_appids.insert(aid.clone()) {
                continue;
            }

            games.push(GameItem {
                id: format!("steam-{aid}"),
                name: gname,
                platform: "steam".to_string(),
                installed: true,
                cover_url: Some(format!(
                    "https://cdn.cloudflare.steamstatic.com/steam/apps/{aid}/library_600x900.jpg"
                )),
                hero_url: Some(format!(
                    "https://cdn.cloudflare.steamstatic.com/steam/apps/{aid}/library_hero.jpg"
                )),
                size_bytes,
                playtime_hours: None,
                launch_target: format!("steam://rungameid/{aid}"),
                install_target: None,
                uninstall_target: Some(format!("steam://uninstall/{aid}")),
                can_uninstall: true,
                minecraft_clients: Vec::new(),
                default_minecraft_id: None,
            });
        }
    }

    games
}

fn extract_xml_tag(block: &str, tag: &str) -> Option<String> {
    let open = format!("<{tag}>");
    let close = format!("</{tag}>");
    let start = block.find(&open)? + open.len();
    let end = block[start..].find(&close)? + start;
    let inner = block[start..end].trim();
    let cleaned = inner
        .strip_prefix("<![CDATA[")
        .and_then(|s| s.strip_suffix("]]>"))
        .unwrap_or(inner)
        .trim();
    let decoded = cleaned
        .replace("&amp;", "&")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">");
    Some(decoded)
}

fn build_steam_games_xml_url(profile_input: &str) -> Option<String> {
    let mut trimmed = profile_input.trim();
    if trimmed.is_empty() {
        return None;
    }
    trimmed = trimmed
        .strip_prefix("https://")
        .or_else(|| trimmed.strip_prefix("http://"))
        .unwrap_or(trimmed);
    trimmed = trimmed.strip_prefix("www.").unwrap_or(trimmed);
    trimmed = trimmed.trim_end_matches('/');

    if trimmed.chars().all(|c| c.is_ascii_digit()) && trimmed.len() == 17 {
        return Some(format!(
            "https://steamcommunity.com/profiles/{trimmed}/games/?tab=all&xml=1"
        ));
    }

    if let Some(idx) = trimmed.to_lowercase().find("steamcommunity.com/") {
        let after = &trimmed[idx + "steamcommunity.com/".len()..];
        let mut parts = after.split(['/', '?', '#']).filter(|s| !s.is_empty());
        if let (Some(kind), Some(ident)) = (parts.next(), parts.next()) {
            let kind_l = kind.to_lowercase();
            if kind_l == "profiles" || kind_l == "id" {
                return Some(format!(
                    "https://steamcommunity.com/{kind_l}/{ident}/games/?tab=all&xml=1"
                ));
            }
        }
    }

    let ident = trimmed.split(['/', '?', '#']).next().unwrap_or("").trim();
    if ident.is_empty() {
        None
    } else {
        Some(format!(
            "https://steamcommunity.com/id/{ident}/games/?tab=all&xml=1"
        ))
    }
}

async fn fetch_steam_owned_games(
    profile_input: &str,
) -> (Vec<(String, String, Option<f32>)>, bool) {
    let Some(url) = build_steam_games_xml_url(profile_input) else {
        return (Vec::new(), false);
    };

    let Ok(client) = reqwest::Client::builder()
        .timeout(Duration::from_secs(5))
        .user_agent("RoyPC/1.2")
        .build()
    else {
        return (Vec::new(), false);
    };

    let Ok(resp) = client.get(&url).send().await else {
        return (Vec::new(), false);
    };
    if !resp.status().is_success() {
        return (Vec::new(), false);
    }
    let Ok(body) = resp.text().await else {
        return (Vec::new(), false);
    };

    if !body.contains("<games>") {
        let lower = body.to_lowercase();
        let is_private = lower.contains("this profile is private")
            || lower.contains("профиль скрыт")
            || lower.contains("game details")
            || (lower.contains("<error>") && lower.contains("private"));
        return (Vec::new(), is_private);
    }

    let mut parsed = Vec::new();
    let mut rest = body.as_str();
    while let Some(start) = rest.find("<game>") {
        let after = &rest[start + 6..];
        let Some(end) = after.find("</game>") else {
            break;
        };
        let block = &after[..end];
        if let (Some(appid), Some(name)) = (
            extract_xml_tag(block, "appID"),
            extract_xml_tag(block, "name"),
        ) {
            let hours = extract_xml_tag(block, "hoursOnRecord")
                .and_then(|h| h.replace(',', "").parse::<f32>().ok());
            parsed.push((appid, name, hours));
        }
        rest = &after[end + 7..];
    }

    (parsed, false)
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct EpicManifest {
    display_name: Option<String>,
    app_name: Option<String>,
    main_game_app_name: Option<String>,
    install_size: Option<u64>,
    launch_executable: Option<String>,
    #[serde(rename = "bIsIncompleteInstall")]
    b_is_incomplete_install: Option<bool>,
}

static EPIC_LAUNCH_EXES: Lazy<Mutex<HashMap<String, String>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

fn scan_epic_installed() -> Vec<GameItem> {
    let program_data = std::env::var("PROGRAMDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from(r"C:\ProgramData"));
    let manifests_dir = program_data
        .join("Epic")
        .join("EpicGamesLauncher")
        .join("Data")
        .join("Manifests");
    let Ok(entries) = fs::read_dir(&manifests_dir) else {
        return Vec::new();
    };

    let mut games = Vec::new();
    let mut seen = HashSet::new();
    let mut exe_map: HashMap<String, String> = HashMap::new();

    for entry in entries.flatten() {
        if entry.path().extension().and_then(|e| e.to_str()) != Some("item") {
            continue;
        }
        let Ok(raw) = fs::read_to_string(entry.path()) else {
            continue;
        };
        let Ok(m) = serde_json::from_str::<EpicManifest>(&raw) else {
            continue;
        };
        if m.b_is_incomplete_install.unwrap_or(false) {
            continue;
        }
        let (Some(display_name), Some(app_name)) = (m.display_name, m.app_name) else {
            continue;
        };
        if let Some(main_app) = &m.main_game_app_name {
            if !main_app.is_empty() && main_app != &app_name {
                continue;
            }
        }
        if !seen.insert(app_name.clone()) {
            continue;
        }

        let gid = format!("epic-{app_name}");
        if let Some(ref lexe) = m.launch_executable {
            if let Some(fname) = Path::new(lexe)
                .file_name()
                .and_then(|n| n.to_str())
                .map(|s| s.to_lowercase())
            {
                if !fname.is_empty() {
                    exe_map.insert(gid.clone(), fname);
                }
            }
        }

        games.push(GameItem {
            id: gid,
            name: display_name,
            platform: "epic".to_string(),
            installed: true,
            cover_url: None,
            hero_url: None,
            size_bytes: m.install_size,
            playtime_hours: None,
            launch_target: format!("com.epicgames.launcher://apps/{app_name}?action=launch&silent=true"),
            install_target: None,
            uninstall_target: Some("com.epicgames.launcher://store/library".to_string()),
            can_uninstall: false,
            minecraft_clients: Vec::new(),
            default_minecraft_id: None,
        });
    }

    if let Ok(mut guard) = EPIC_LAUNCH_EXES.lock() {
        *guard = exe_map;
    }

    games
}

fn battlenet_uri_for_title(name: &str) -> &'static str {
    let lower = name.to_lowercase();
    if lower.contains("overwatch") {
        "battlenet://Pro"
    } else if lower.contains("diablo iv") {
        "battlenet://Fen"
    } else if lower.contains("diablo iii") {
        "battlenet://D3"
    } else if lower.contains("diablo ii") {
        "battlenet://OSI"
    } else if lower.contains("world of warcraft") {
        "battlenet://WoW"
    } else if lower.contains("hearthstone") {
        "battlenet://WTCG"
    } else if lower.contains("call of duty") {
        "battlenet://AUKS"
    } else if lower.contains("starcraft ii") {
        "battlenet://S2"
    } else if lower.contains("starcraft") {
        "battlenet://S1"
    } else if lower.contains("heroes of the storm") {
        "battlenet://Hero"
    } else if lower.contains("warcraft iii") {
        "battlenet://W3"
    } else {
        "battlenet://"
    }
}

fn scan_battlenet_installed() -> Vec<GameItem> {
    let mut games = Vec::new();
    let mut seen = HashSet::new();
    let paths = [
        r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall",
        r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall",
    ];

    for reg_path in paths {
        let Ok(key) = RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey_with_flags(reg_path, KEY_READ)
        else {
            continue;
        };
        for sub_name in key.enum_keys().flatten() {
            let Ok(sub) = key.open_subkey_with_flags(&sub_name, KEY_READ) else {
                continue;
            };
            let Ok(pub_name) = sub.get_value::<String, _>("Publisher") else {
                continue;
            };
            if !pub_name.to_lowercase().contains("blizzard") {
                continue;
            }
            let Ok(display_name) = sub.get_value::<String, _>("DisplayName") else {
                continue;
            };
            let clean_name = display_name.trim().to_string();
            if clean_name.eq_ignore_ascii_case("Battle.net") || !seen.insert(clean_name.clone()) {
                continue;
            }

            let uninstall_str = sub.get_value::<String, _>("UninstallString").ok();
            let slug: String = clean_name
                .chars()
                .filter(|c| c.is_alphanumeric())
                .collect::<String>()
                .to_lowercase();
            let slug = if slug.is_empty() {
                format!("{:x}", clean_name.len())
            } else {
                slug
            };

            games.push(GameItem {
                id: format!("bnet-{slug}"),
                name: clean_name.clone(),
                platform: "battlenet".to_string(),
                installed: true,
                cover_url: None,
                hero_url: None,
                size_bytes: None,
                playtime_hours: None,
                launch_target: battlenet_uri_for_title(&clean_name).to_string(),
                install_target: None,
                uninstall_target: uninstall_str.clone(),
                can_uninstall: uninstall_str.is_some(),
                minecraft_clients: Vec::new(),
                default_minecraft_id: None,
            });
        }
    }

    games
}

fn find_matching_in_dir(dir: &Path, keywords: &[&str], max_depth: usize) -> Option<PathBuf> {
    if !dir.exists() {
        return None;
    }
    #[cfg(windows)]
    use std::os::windows::fs::MetadataExt;

    let mut stack = vec![(dir.to_path_buf(), 0usize)];
    while let Some((cur, depth)) = stack.pop() {
        let Ok(entries) = fs::read_dir(&cur) else {
            continue;
        };
        for entry in entries.flatten() {
            let p = entry.path();
            let Ok(meta) = fs::symlink_metadata(&p) else {
                continue;
            };
            let is_reparse = {
                #[cfg(windows)]
                {
                    meta.file_type().is_symlink() || (meta.file_attributes() & 0x0400) != 0
                }
                #[cfg(not(windows))]
                {
                    meta.file_type().is_symlink()
                }
            };
            if is_reparse {
                continue;
            }
            if meta.is_dir() {
                if depth < max_depth {
                    stack.push((p, depth + 1));
                }
            } else {
                let ext = p
                    .extension()
                    .and_then(|e| e.to_str())
                    .unwrap_or("")
                    .to_lowercase();
                if ext != "exe" && ext != "lnk" {
                    continue;
                }
                let fname = p
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("")
                    .to_lowercase();
                if fname.contains("uninstall")
                    || fname.contains("unins")
                    || fname.contains("setup")
                    || fname.contains("installer")
                    || fname.contains("install")
                    || fname.contains("updater")
                {
                    continue;
                }
                if keywords.iter().any(|k| fname.contains(k)) {
                    return Some(p);
                }
            }
        }
    }
    None
}

fn detect_minecraft_clients(custom_clients: &[MinecraftClient]) -> Vec<MinecraftClient> {
    let mut found: Vec<MinecraftClient> = Vec::new();
    let mut seen_ids = HashSet::new();

    let user_profile = std::env::var("USERPROFILE").ok().map(PathBuf::from);
    let appdata = std::env::var("APPDATA").ok().map(PathBuf::from);
    let local_appdata = std::env::var("LOCALAPPDATA").ok().map(PathBuf::from);

    let mut search_roots: Vec<(PathBuf, usize)> = Vec::new();
    if let Some(ref up) = user_profile {
        search_roots.push((up.join("Desktop"), 1));
        search_roots.push((up.join("Downloads"), 1));
    }
    if let Some(ref ad) = appdata {
        search_roots.push((
            ad.join("Microsoft").join("Windows").join("Start Menu").join("Programs"),
            2,
        ));
    }
    search_roots.push((
        PathBuf::from(r"C:\ProgramData\Microsoft\Windows\Start Menu\Programs"),
        2,
    ));

    let defs: Vec<(&str, &str, Vec<PathBuf>, Vec<&str>)> = vec![
        (
            "cristalix",
            "Cristalix",
            user_profile
                .iter()
                .map(|u| u.join(".cristalix").join("CristalixLauncher.exe"))
                .chain(
                    local_appdata
                        .iter()
                        .map(|l| l.join("Programs").join("Cristalix").join("Cristalix.exe")),
                )
                .collect(),
            vec!["cristalix"],
        ),
        (
            "streamcraft",
            "StreamCraft",
            user_profile
                .iter()
                .map(|u| u.join(".streamcraft").join("StreamCraft.exe"))
                .collect(),
            vec!["streamcraft"],
        ),
        (
            "gribland",
            "GribLand",
            user_profile
                .iter()
                .map(|u| u.join(".gribland").join("GribLand.exe"))
                .chain(
                    local_appdata
                        .iter()
                        .map(|l| l.join("Programs").join("gribland").join("GribLand.exe")),
                )
                .collect(),
            vec!["gribland"],
        ),
        (
            "tlauncher",
            "TLauncher",
            appdata
                .iter()
                .map(|a| a.join(".minecraft").join("TLauncher.exe"))
                .chain(appdata.iter().map(|a| a.join(".tlauncher").join("TLauncher.exe")))
                .collect(),
            vec!["tlauncher"],
        ),
        (
            "prism",
            "Prism Launcher",
            local_appdata
                .iter()
                .map(|l| l.join("Programs").join("PrismLauncher").join("prismlauncher.exe"))
                .chain(std::iter::once(PathBuf::from(
                    r"C:\Program Files\PrismLauncher\prismlauncher.exe",
                )))
                .collect(),
            vec!["prismlauncher", "prism launcher"],
        ),
        (
            "modrinth",
            "Modrinth App",
            local_appdata
                .iter()
                .map(|l| l.join("Modrinth App").join("Modrinth App.exe"))
                .collect(),
            vec!["modrinth"],
        ),
        (
            "official",
            "Официальный Minecraft",
            vec![
                PathBuf::from(r"C:\XboxGames\Minecraft Launcher\Content\Minecraft.exe"),
                PathBuf::from(r"C:\Program Files (x86)\Minecraft Launcher\MinecraftLauncher.exe"),
            ],
            vec!["minecraft launcher", "minecraft.exe"],
        ),
    ];

    for (id, name, direct_paths, keywords) in defs {
        let mut resolved: Option<PathBuf> = direct_paths.into_iter().find(|p| p.exists());
        if resolved.is_none() {
            for (root, depth) in &search_roots {
                if let Some(hit) = find_matching_in_dir(root, &keywords, *depth) {
                    resolved = Some(hit);
                    break;
                }
            }
        }
        if let Some(path) = resolved {
            if seen_ids.insert(id.to_string()) {
                found.push(MinecraftClient {
                    id: id.to_string(),
                    name: name.to_string(),
                    exe_path: path.to_string_lossy().to_string(),
                    source: "auto".to_string(),
                });
            }
        }
    }

    for c in custom_clients {
        if Path::new(&c.exe_path).exists() && seen_ids.insert(c.id.clone()) {
            found.push(c.clone());
        }
    }

    found
}

fn find_newest_roblox_exe(exe_name: &str) -> Option<PathBuf> {
    let local = std::env::var("LOCALAPPDATA").ok().map(PathBuf::from)?;
    let versions_dir = local.join("Roblox").join("Versions");
    let entries = fs::read_dir(&versions_dir).ok()?;
    let mut best: Option<(std::time::SystemTime, PathBuf)> = None;
    for entry in entries.flatten() {
        let candidate = entry.path().join(exe_name);
        if candidate.exists() {
            let mod_time = candidate
                .metadata()
                .and_then(|m| m.modified())
                .unwrap_or(std::time::SystemTime::UNIX_EPOCH);
            if best.as_ref().map(|(t, _)| mod_time > *t).unwrap_or(true) {
                best = Some((mod_time, candidate));
            }
        }
    }
    best.map(|(_, p)| p)
}

#[tauri::command]
pub async fn scan_game_library() -> GameLibraryResponse {
    let user_data = load_user_data();

    let steam_root = tokio::task::spawn_blocking(find_steam_root)
        .await
        .ok()
        .flatten();

    let mut steam_detected_id = user_data.steam_profile_override.clone();
    if steam_detected_id.is_none() {
        if let Some(ref sr) = steam_root {
            steam_detected_id = detect_steam_id_from_vdf(sr);
        }
    }

    let mut steam_games = if let Some(ref sr) = steam_root {
        let sr_clone = sr.clone();
        tokio::task::spawn_blocking(move || scan_steam_installed(&sr_clone))
            .await
            .unwrap_or_default()
    } else {
        Vec::new()
    };

    let mut steam_profile_private = false;
    if let Some(ref profile_id) = steam_detected_id {
        let (owned, is_priv) = fetch_steam_owned_games(profile_id).await;
        steam_profile_private = is_priv;
        let mut by_id: HashMap<String, usize> = HashMap::new();
        for (idx, g) in steam_games.iter().enumerate() {
            by_id.insert(g.id.clone(), idx);
        }
        for (appid, name, hours) in owned {
            let gid = format!("steam-{appid}");
            if let Some(&idx) = by_id.get(&gid) {
                steam_games[idx].playtime_hours = hours;
            } else {
                steam_games.push(GameItem {
                    id: gid,
                    name,
                    platform: "steam".to_string(),
                    installed: false,
                    cover_url: Some(format!(
                        "https://cdn.cloudflare.steamstatic.com/steam/apps/{appid}/library_600x900.jpg"
                    )),
                    hero_url: Some(format!(
                        "https://cdn.cloudflare.steamstatic.com/steam/apps/{appid}/library_hero.jpg"
                    )),
                    size_bytes: None,
                    playtime_hours: hours,
                    launch_target: format!("steam://rungameid/{appid}"),
                    install_target: Some(format!("steam://install/{appid}")),
                    uninstall_target: None,
                    can_uninstall: false,
                    minecraft_clients: Vec::new(),
                    default_minecraft_id: None,
                });
            }
        }
    }

    let epic_games = tokio::task::spawn_blocking(scan_epic_installed)
        .await
        .unwrap_or_default();
    let bnet_games = tokio::task::spawn_blocking(scan_battlenet_installed)
        .await
        .unwrap_or_default();

    let custom_mc = user_data.custom_minecraft_clients.clone();
    let mc_clients =
        tokio::task::spawn_blocking(move || detect_minecraft_clients(&custom_mc))
            .await
            .unwrap_or_default();

    let mut all_games = Vec::new();

    // Single unified Minecraft card
    if !mc_clients.is_empty() {
        let default_id = user_data
            .default_minecraft_client_id
            .clone()
            .filter(|id| mc_clients.iter().any(|c| &c.id == id))
            .unwrap_or_else(|| mc_clients[0].id.clone());
        let default_path = mc_clients
            .iter()
            .find(|c| c.id == default_id)
            .map(|c| c.exe_path.clone())
            .unwrap_or_default();

        all_games.push(GameItem {
            id: "minecraft-hub".to_string(),
            name: "Minecraft".to_string(),
            platform: "minecraft".to_string(),
            installed: true,
            cover_url: None,
            hero_url: None,
            size_bytes: None,
            playtime_hours: None,
            launch_target: default_path,
            install_target: None,
            uninstall_target: None,
            can_uninstall: false,
            minecraft_clients: mc_clients,
            default_minecraft_id: Some(default_id),
        });
    }

    // Roblox Player & Studio
    if let Some(rbx) = find_newest_roblox_exe("RobloxPlayerBeta.exe") {
        all_games.push(GameItem {
            id: "roblox-player".to_string(),
            name: "Roblox".to_string(),
            platform: "roblox".to_string(),
            installed: true,
            cover_url: None,
            hero_url: None,
            size_bytes: None,
            playtime_hours: None,
            launch_target: rbx.to_string_lossy().to_string(),
            install_target: None,
            uninstall_target: None,
            can_uninstall: false,
            minecraft_clients: Vec::new(),
            default_minecraft_id: None,
        });
    }
    if let Some(rbs) = find_newest_roblox_exe("RobloxStudioBeta.exe") {
        all_games.push(GameItem {
            id: "roblox-studio".to_string(),
            name: "Roblox Studio".to_string(),
            platform: "roblox".to_string(),
            installed: true,
            cover_url: None,
            hero_url: None,
            size_bytes: None,
            playtime_hours: None,
            launch_target: rbs.to_string_lossy().to_string(),
            install_target: None,
            uninstall_target: None,
            can_uninstall: false,
            minecraft_clients: Vec::new(),
            default_minecraft_id: None,
        });
    }

    for place in &user_data.roblox_places {
        all_games.push(GameItem {
            id: place.id.clone(),
            name: place.name.clone(),
            platform: "roblox".to_string(),
            installed: true,
            cover_url: place.cover_url.clone(),
            hero_url: None,
            size_bytes: None,
            playtime_hours: None,
            launch_target: format!("roblox://placeId={}", place.place_id),
            install_target: None,
            uninstall_target: None,
            can_uninstall: true,
            minecraft_clients: Vec::new(),
            default_minecraft_id: None,
        });
    }

    for cg in &user_data.custom_games {
        all_games.push(GameItem {
            id: cg.id.clone(),
            name: cg.name.clone(),
            platform: "custom".to_string(),
            installed: Path::new(&cg.exe_path).exists(),
            cover_url: cg.cover_url.clone(),
            hero_url: None,
            size_bytes: None,
            playtime_hours: None,
            launch_target: cg.exe_path.clone(),
            install_target: None,
            uninstall_target: None,
            can_uninstall: true,
            minecraft_clients: Vec::new(),
            default_minecraft_id: None,
        });
    }

    all_games.extend(steam_games);
    all_games.extend(epic_games);
    all_games.extend(bnet_games);

    let latest_user_data = {
        let _lock = USER_DATA_LOCK.lock().ok();
        load_user_data()
    };

    // Apply locally tracked playtime hours for non-Steam games (or Steam fallback)
    for g in &mut all_games {
        if g.playtime_hours.is_none() {
            if let Some(&secs) = latest_user_data.local_playtime_seconds.get(&g.id) {
                if secs >= 180 {
                    let hrs = ((secs as f32 / 3600.0 * 10.0).round() / 10.0).max(0.1);
                    g.playtime_hours = Some(hrs);
                }
            }
        }
    }

    // Sort: installed first, then alphabetically
    all_games.sort_by(|a, b| {
        b.installed
            .cmp(&a.installed)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    let resp = GameLibraryResponse {
        games: all_games,
        user_data: latest_user_data,
        steam_detected_id,
        steam_profile_private,
    };
    if let Ok(mut guard) = CACHED_LIBRARY.lock() {
        *guard = Some(resp.clone());
    }
    resp
}

static PENDING_PLAYTIME: Lazy<Mutex<HashMap<String, u64>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

pub fn flush_playtime_now() {
    let drained: Vec<(String, u64)> = {
        let Ok(mut pending) = PENDING_PLAYTIME.lock() else {
            return;
        };
        if pending.is_empty() {
            return;
        }
        pending.drain().collect()
    };
    if let Ok(_lock) = USER_DATA_LOCK.lock() {
        let mut data = load_user_data();
        for (id, secs) in drained {
            let entry = data.local_playtime_seconds.entry(id).or_insert(0);
            *entry = entry.saturating_add(secs);
        }
        let _ = save_user_data_to_disk(&data);
        if let Ok(mut guard) = CACHED_LIBRARY.lock() {
            if let Some(ref mut cached) = *guard {
                cached.user_data.local_playtime_seconds = data.local_playtime_seconds.clone();
            }
        }
    }
}

pub fn spawn_playtime_tracker(app: AppHandle) {
    std::thread::spawn(move || {
        use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};
        let mut sys = System::new();
        let mut flush_ticks: u32 = 0;
        let mut last_active_ids: HashSet<String> = HashSet::new();

        loop {
            std::thread::sleep(Duration::from_secs(30));
            sys.refresh_processes_specifics(
                ProcessesToUpdate::All,
                true,
                ProcessRefreshKind::nothing()
                    .with_cmd(UpdateKind::OnlyIfNotSet)
                    .with_exe(UpdateKind::OnlyIfNotSet),
            );

            let proc_list: Vec<(String, String, String)> = sys
                .processes()
                .values()
                .map(|p| {
                    let name = p.name().to_string_lossy().to_lowercase();
                    let cmd = p
                        .cmd()
                        .iter()
                        .map(|s| s.to_string_lossy().to_lowercase())
                        .collect::<Vec<_>>()
                        .join(" ");
                    let exe = p
                        .exe()
                        .and_then(|e| e.to_str())
                        .map(|s| s.to_lowercase())
                        .unwrap_or_default();
                    (name, cmd, exe)
                })
                .collect();

            let custom_games = {
                let _lock = USER_DATA_LOCK.lock().ok();
                load_user_data().custom_games
            };
            let mut matched_ids: HashSet<String> = HashSet::new();

            // Minecraft: count actual game JVMs/clients, not idle launchers or unrelated Java IDEs
            let mc_cmd_markers = [
                "minecraft",
                "mojang",
                "net.minecraft",
                "fabric",
                "forge",
                "optifine",
                "cristalix",
                "streamcraft",
                "gribland",
            ];
            let mc_running = proc_list.iter().any(|(name, cmd, exe)| {
                if name == "minecraft.windows.exe" {
                    return true;
                }
                if name == "java.exe" || name == "javaw.exe" {
                    return mc_cmd_markers
                        .iter()
                        .any(|m| cmd.contains(m) || (cmd.is_empty() && exe.contains(m)));
                }
                if (name.contains("cristalix")
                    || name.contains("streamcraft")
                    || name.contains("gribland"))
                    && (cmd.contains("-jar")
                        || cmd.contains(".jar")
                        || cmd.contains("jvm")
                        || (cmd.is_empty() && !exe.is_empty()))
                {
                    return true;
                }
                false
            });
            if mc_running {
                matched_ids.insert("minecraft-hub".to_string());
            }

            if proc_list
                .iter()
                .any(|(n, _, _)| n == "robloxplayerbeta.exe")
            {
                matched_ids.insert("roblox-player".to_string());
            }
            if proc_list
                .iter()
                .any(|(n, _, _)| n == "robloxstudiobeta.exe")
            {
                matched_ids.insert("roblox-studio".to_string());
            }

            for cg in &custom_games {
                if let Some(exe_name) = Path::new(&cg.exe_path)
                    .file_name()
                    .and_then(|s| s.to_str())
                    .map(|s| s.to_lowercase())
                {
                    if proc_list.iter().any(|(n, _, _)| n == &exe_name) {
                        matched_ids.insert(cg.id.clone());
                    }
                }
            }

            // Match installed Epic games by LaunchExecutable first, then heuristic
            let epic_exes = EPIC_LAUNCH_EXES
                .lock()
                .map(|g| g.clone())
                .unwrap_or_default();
            for (gid, exe_name) in &epic_exes {
                if proc_list.iter().any(|(n, _, _)| n == exe_name) {
                    matched_ids.insert(gid.clone());
                }
            }

            // Heuristic match for installed Epic / Battle.net games from cached library
            if let Ok(guard) = CACHED_LIBRARY.lock() {
                if let Some(ref lib) = *guard {
                    for g in &lib.games {
                        if !g.installed || (g.platform != "epic" && g.platform != "battlenet") {
                            continue;
                        }
                        let clean = g
                            .name
                            .chars()
                            .filter(|c| c.is_ascii_alphanumeric())
                            .collect::<String>()
                            .to_lowercase();
                        if clean.len() >= 4
                            && proc_list.iter().any(|(n, _, _)| {
                                let proc_clean = n
                                    .strip_suffix(".exe")
                                    .unwrap_or(n)
                                    .chars()
                                    .filter(|c| c.is_ascii_alphanumeric())
                                    .collect::<String>();
                                proc_clean.len() >= 4 && proc_clean.contains(&clean)
                            })
                        {
                            matched_ids.insert(g.id.clone());
                        }
                    }
                }
            }

            if let Ok(mut pending) = PENDING_PLAYTIME.lock() {
                for id in &matched_ids {
                    let entry = pending.entry(id.clone()).or_insert(0);
                    *entry = entry.saturating_add(30);
                }
            }

            let exited_game = !last_active_ids.is_subset(&matched_ids);
            last_active_ids = matched_ids;
            flush_ticks += 1;

            let has_pending = PENDING_PLAYTIME
                .lock()
                .map(|p| !p.is_empty())
                .unwrap_or(false);
            if has_pending && (flush_ticks >= 4 || exited_game) {
                flush_ticks = 0;
                flush_playtime_now();
                if let Ok(guard) = CACHED_LIBRARY.lock() {
                    if let Some(ref cached) = *guard {
                        let _ = app.emit("playtime-updated", &cached.user_data.local_playtime_seconds);
                    }
                }
            }
        }
    });
}

#[cfg(windows)]
fn shell_open_with_params(target: &str, params: Option<&str>) -> Result<(), String> {
    use windows::core::PCWSTR;
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    let verb: Vec<u16> = "open\0".encode_utf16().collect();
    let file: Vec<u16> = target
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();
    let args_vec: Option<Vec<u16>> = params.map(|p| {
        p.encode_utf16()
            .chain(std::iter::once(0))
            .collect()
    });
    let args_ptr = args_vec
        .as_ref()
        .map(|v| PCWSTR(v.as_ptr()))
        .unwrap_or(PCWSTR::null());

    let dir_vec: Option<Vec<u16>> = if !target.contains("://") {
        Path::new(target)
            .parent()
            .filter(|p| !p.as_os_str().is_empty() && p.exists())
            .map(|p| {
                p.to_string_lossy()
                    .encode_utf16()
                    .chain(std::iter::once(0))
                    .collect()
            })
    } else {
        None
    };
    let dir_ptr = dir_vec
        .as_ref()
        .map(|v| PCWSTR(v.as_ptr()))
        .unwrap_or(PCWSTR::null());

    let hinst = unsafe {
        ShellExecuteW(
            None,
            PCWSTR(verb.as_ptr()),
            PCWSTR(file.as_ptr()),
            args_ptr,
            dir_ptr,
            SW_SHOWNORMAL,
        )
    };
    if hinst.0 as isize > 32 {
        Ok(())
    } else {
        Err("Не удалось запустить игру или лаунчер.".to_string())
    }
}

#[cfg(windows)]
fn shell_open_target(target: &str) -> Result<(), String> {
    shell_open_with_params(target, None)
}

pub(crate) fn split_command_line(raw: &str) -> (&str, Option<&str>) {
    let trimmed = raw.trim();
    if let Some(rest) = trimmed.strip_prefix('"') {
        if let Some(end_quote) = rest.find('"') {
            let exe = &rest[..end_quote];
            let args = rest[end_quote + 1..].trim();
            return (exe, if args.is_empty() { None } else { Some(args) });
        }
    }
    if let Some(exe_idx) = trimmed
        .as_bytes()
        .windows(5)
        .position(|w| w.eq_ignore_ascii_case(b".exe "))
    {
        let exe = &trimmed[..exe_idx + 4];
        let args = trimmed[exe_idx + 5..].trim();
        return (exe, if args.is_empty() { None } else { Some(args) });
    }
    (trimmed, None)
}

#[cfg(windows)]
fn shell_open_command_line(raw: &str) -> Result<(), String> {
    let (exe, args) = split_command_line(raw);
    shell_open_with_params(exe, args)
}

#[cfg(not(windows))]
fn shell_open_target(_target: &str) -> Result<(), String> {
    Ok(())
}

#[cfg(not(windows))]
fn shell_open_command_line(_raw: &str) -> Result<(), String> {
    Ok(())
}

#[tauri::command]
pub fn launch_game(
    app: AppHandle,
    state: State<'_, SettingsState>,
    target: String,
    minecraft_client_path: Option<String>,
) -> Result<(), String> {
    let user_data = load_user_data();
    if user_data.auto_game_mode_on_launch {
        let _ = crate::system_tools::set_game_mode(app, state, true);
    }

    let final_target = minecraft_client_path.unwrap_or(target);
    if final_target.trim().is_empty() {
        return Err("Путь для запуска игры не указан.".to_string());
    }
    shell_open_target(&final_target)
}

#[tauri::command]
pub fn install_library_game(target: String) -> Result<(), String> {
    shell_open_target(&target)
}

#[tauri::command]
pub fn uninstall_library_game(platform: String, target: String) -> Result<(), String> {
    if platform == "battlenet" {
        shell_open_command_line(&target)
    } else {
        shell_open_target(&target)
    }
}

#[tauri::command]
pub fn save_library_user_data(mut data: LibraryUserData) -> Result<LibraryUserData, String> {
    let _lock = USER_DATA_LOCK
        .lock()
        .map_err(|_| "Ошибка блокировки библиотеки".to_string())?;
    let existing = load_user_data();
    for (k, v) in existing.local_playtime_seconds {
        data.local_playtime_seconds.entry(k).or_insert(v);
    }
    save_user_data_to_disk(&data)?;
    if let Ok(mut guard) = CACHED_LIBRARY.lock() {
        if let Some(ref mut cached) = *guard {
            cached.user_data = data.clone();
        }
    }
    Ok(data)
}

#[tauri::command]
pub fn get_favorite_games() -> Vec<GameItem> {
    let Ok(guard) = CACHED_LIBRARY.lock() else {
        return Vec::new();
    };
    let Some(ref lib) = *guard else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for fav_id in &lib.user_data.favorites {
        if let Some(g) = lib.games.iter().find(|g| g.installed && &g.id == fav_id) {
            out.push(g.clone());
            if out.len() >= 5 {
                break;
            }
        }
    }
    out
}

#[tauri::command]
pub fn pick_exe_file() -> Option<String> {
    rfd::FileDialog::new()
        .add_filter("Игры и ярлыки", &["exe", "lnk"])
        .pick_file()
        .map(|p| p.to_string_lossy().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn steam_url_normalization() {
        assert_eq!(
            build_steam_games_xml_url("76561198000000000").as_deref(),
            Some("https://steamcommunity.com/profiles/76561198000000000/games/?tab=all&xml=1")
        );
        assert_eq!(
            build_steam_games_xml_url("steamcommunity.com/id/roywals/games/?tab=all").as_deref(),
            Some("https://steamcommunity.com/id/roywals/games/?tab=all&xml=1")
        );
        assert_eq!(
            build_steam_games_xml_url("https://steamcommunity.com/profiles/76561198000000000/home").as_deref(),
            Some("https://steamcommunity.com/profiles/76561198000000000/games/?tab=all&xml=1")
        );
    }

    #[test]
    fn command_line_split_is_utf8_safe() {
        let (exe, args) = split_command_line(r#"C:\Игры\Overwatch\Agent.exe --uninstall --lang=ru"#);
        assert_eq!(exe, r#"C:\Игры\Overwatch\Agent.exe"#);
        assert_eq!(args, Some("--uninstall --lang=ru"));
    }

    #[test]
    fn xml_tag_decodes_entities() {
        let block = "<name><![CDATA[Tom Clancy&apos;s Rainbow &amp; Six]]></name>";
        assert_eq!(
            extract_xml_tag(block, "name").as_deref(),
            Some("Tom Clancy's Rainbow & Six")
        );
    }

    #[test]
    fn vdf_value_unescapes_quotes_and_slashes() {
        let line = "\t\"name\"\t\t\"Counter-Strike \\\"2\\\" \\\\ Global\"";
        assert_eq!(
            extract_vdf_value(line, "name").as_deref(),
            Some("Counter-Strike \"2\" \\ Global")
        );
    }
}
