use once_cell::sync::Lazy;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, State};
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
    Some(inner[..end].replace("\\\\", "\\"))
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
    let mut first_id: Option<String> = None;
    let mut is_most_recent = false;

    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with('"') && trimmed.ends_with('"') && !trimmed.contains('\t') {
            let candidate = trimmed.trim_matches('"');
            if candidate.len() == 17 && candidate.chars().all(|c| c.is_ascii_digit()) {
                if current_id.is_some() && is_most_recent {
                    return current_id;
                }
                if first_id.is_none() {
                    first_id = Some(candidate.to_string());
                }
                current_id = Some(candidate.to_string());
                is_most_recent = false;
            }
        } else if let Some(val) = extract_vdf_value(trimmed, "MostRecent") {
            if val == "1" {
                is_most_recent = true;
            }
        }
    }
    if is_most_recent && current_id.is_some() {
        current_id
    } else {
        first_id
    }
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
    Some(cleaned.to_string())
}

async fn fetch_steam_owned_games(
    profile_input: &str,
) -> (Vec<(String, String, Option<f32>)>, bool) {
    let trimmed = profile_input.trim().trim_end_matches('/');
    let url = if trimmed.chars().all(|c| c.is_ascii_digit()) && trimmed.len() == 17 {
        format!("https://steamcommunity.com/profiles/{trimmed}/games/?tab=all&xml=1")
    } else if trimmed.contains("steamcommunity.com/") {
        format!("{trimmed}/games/?tab=all&xml=1")
    } else {
        format!("https://steamcommunity.com/id/{trimmed}/games/?tab=all&xml=1")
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
        let is_private = body.contains("<error>") || body.contains("private");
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
    #[serde(rename = "bIsIncompleteInstall")]
    b_is_incomplete_install: Option<bool>,
}

fn scan_epic_installed() -> Vec<GameItem> {
    let manifests_dir = PathBuf::from(r"C:\ProgramData\Epic\EpicGamesLauncher\Data\Manifests");
    let Ok(entries) = fs::read_dir(&manifests_dir) else {
        return Vec::new();
    };

    let mut games = Vec::new();
    let mut seen = HashSet::new();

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

        games.push(GameItem {
            id: format!("epic-{app_name}"),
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
            let slug = clean_name
                .chars()
                .filter(|c| c.is_ascii_alphanumeric())
                .collect::<String>()
                .to_lowercase();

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
    let mut stack = vec![(dir.to_path_buf(), 0usize)];
    while let Some((cur, depth)) = stack.pop() {
        let Ok(entries) = fs::read_dir(&cur) else {
            continue;
        };
        for entry in entries.flatten() {
            let p = entry.path();
            let Ok(meta) = entry.metadata() else {
                continue;
            };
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
                if fname.contains("uninstall") || fname.contains("unins") {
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

    // Apply locally tracked playtime hours for non-Steam games (or Steam fallback)
    for g in &mut all_games {
        if g.playtime_hours.is_none() {
            if let Some(&secs) = user_data.local_playtime_seconds.get(&g.id) {
                if secs >= 60 {
                    g.playtime_hours = Some((secs as f32 / 3600.0 * 10.0).round() / 10.0);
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
        user_data,
        steam_detected_id,
        steam_profile_private,
    };
    if let Ok(mut guard) = CACHED_LIBRARY.lock() {
        *guard = Some(resp.clone());
    }
    resp
}

pub fn spawn_playtime_tracker() {
    tauri::async_runtime::spawn(async move {
        use sysinfo::{ProcessesToUpdate, System};
        let mut sys = System::new();
        let mut flush_ticks: u32 = 0;
        let mut dirty = false;

        loop {
            tokio::time::sleep(Duration::from_secs(30)).await;
            sys.refresh_processes(ProcessesToUpdate::All, true);

            let running_names: Vec<String> = sys
                .processes()
                .values()
                .map(|p| p.name().to_string_lossy().to_lowercase())
                .collect();

            let mut data = load_user_data();
            let mut matched_ids: HashSet<String> = HashSet::new();

            // Minecraft (Java / Cristalix / StreamCraft / GribLand / TLauncher / Prism / Modrinth)
            let mc_keywords = [
                "javaw.exe",
                "cristalix",
                "streamcraft",
                "gribland",
                "tlauncher",
                "prismlauncher",
                "modrinth",
            ];
            if running_names
                .iter()
                .any(|n| mc_keywords.iter().any(|k| n.contains(k)))
            {
                matched_ids.insert("minecraft-hub".to_string());
            }

            if running_names.iter().any(|n| n == "robloxplayerbeta.exe") {
                matched_ids.insert("roblox-player".to_string());
            }
            if running_names.iter().any(|n| n == "robloxstudiobeta.exe") {
                matched_ids.insert("roblox-studio".to_string());
            }

            for cg in &data.custom_games {
                if let Some(exe_name) = Path::new(&cg.exe_path)
                    .file_name()
                    .and_then(|s| s.to_str())
                    .map(|s| s.to_lowercase())
                {
                    if running_names.iter().any(|n| n == &exe_name) {
                        matched_ids.insert(cg.id.clone());
                    }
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
                            && running_names.iter().any(|n| {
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

            if !matched_ids.is_empty() {
                for id in matched_ids {
                    let entry = data.local_playtime_seconds.entry(id).or_insert(0);
                    *entry = entry.saturating_add(30);
                }
                dirty = true;
            }

            flush_ticks += 1;
            if dirty && flush_ticks >= 4 {
                flush_ticks = 0;
                dirty = false;
                let _ = save_user_data_to_disk(&data);
                if let Ok(mut guard) = CACHED_LIBRARY.lock() {
                    if let Some(ref mut cached) = *guard {
                        cached.user_data.local_playtime_seconds =
                            data.local_playtime_seconds.clone();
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

    let hinst = unsafe {
        ShellExecuteW(
            None,
            PCWSTR(verb.as_ptr()),
            PCWSTR(file.as_ptr()),
            args_ptr,
            PCWSTR::null(),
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

#[cfg(windows)]
fn shell_open_command_line(raw: &str) -> Result<(), String> {
    let trimmed = raw.trim();
    if let Some(rest) = trimmed.strip_prefix('"') {
        if let Some(end_quote) = rest.find('"') {
            let exe = &rest[..end_quote];
            let args = rest[end_quote + 1..].trim();
            return shell_open_with_params(exe, if args.is_empty() { None } else { Some(args) });
        }
    }
    if let Some(exe_idx) = trimmed.to_lowercase().find(".exe ") {
        let exe = &trimmed[..exe_idx + 4];
        let args = trimmed[exe_idx + 5..].trim();
        return shell_open_with_params(exe, if args.is_empty() { None } else { Some(args) });
    }
    shell_open_with_params(trimmed, None)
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
pub fn save_library_user_data(data: LibraryUserData) -> Result<LibraryUserData, String> {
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
    lib.games
        .iter()
        .filter(|g| g.installed && lib.user_data.favorites.contains(&g.id))
        .take(3)
        .cloned()
        .collect()
}

#[tauri::command]
pub fn pick_exe_file() -> Option<String> {
    rfd::FileDialog::new()
        .add_filter("Игры и ярлыки", &["exe", "lnk"])
        .pick_file()
        .map(|p| p.to_string_lossy().to_string())
}
