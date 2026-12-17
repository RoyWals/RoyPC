use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanerCategory {
    pub id: String,
    pub title: String,
    pub description: String,
    pub size_bytes: u64,
    pub file_count: u64,
    pub recommended: bool,
    pub requires_admin: bool,
    pub age_filtered: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanerReportItem {
    pub id: String,
    pub title: String,
    pub freed_bytes: u64,
    pub deleted_files: u64,
    pub skipped_files: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanerResult {
    pub total_freed_bytes: u64,
    pub total_deleted_files: u64,
    pub items: Vec<CleanerReportItem>,
}

fn is_reparse_or_symlink(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        meta.file_type().is_symlink() || (meta.file_attributes() & 0x0400) != 0
    }
    #[cfg(not(windows))]
    {
        meta.file_type().is_symlink()
    }
}

fn is_cloud_placeholder(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        (meta.file_attributes() & (0x0040_0000 | 0x0000_1000)) != 0
    }
    #[cfg(not(windows))]
    {
        let _ = meta;
        false
    }
}

fn is_protected_temp_dir(p: &Path) -> bool {
    p.file_name()
        .and_then(|n| n.to_str())
        .map(|n| n.eq_ignore_ascii_case("RoyPC_Downloads"))
        .unwrap_or(false)
}

fn scan_dir_stats(path: &Path, min_age: Option<Duration>) -> (u64, u64) {
    let mut size: u64 = 0;
    let mut count: u64 = 0;
    if !path.exists() {
        return (0, 0);
    }
    let now = SystemTime::now();
    let mut stack = vec![path.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let p = entry.path();
            let Ok(meta) = fs::symlink_metadata(&p) else {
                continue;
            };
            if is_reparse_or_symlink(&meta) {
                continue;
            }
            if meta.is_dir() {
                if is_protected_temp_dir(&p) {
                    continue;
                }
                stack.push(p);
            } else {
                if let Some(age) = min_age {
                    let modified = meta.modified().unwrap_or(now);
                    let elapsed = now.duration_since(modified).unwrap_or(Duration::ZERO);
                    if elapsed < age {
                        continue;
                    }
                }
                size = size.saturating_add(meta.len());
                count = count.saturating_add(1);
            }
        }
    }
    (size, count)
}

fn clean_dir_files(path: &Path, min_age: Option<Duration>) -> (u64, u64, u64) {
    let mut freed: u64 = 0;
    let mut deleted: u64 = 0;
    let mut skipped: u64 = 0;
    if !path.exists() {
        return (0, 0, 0);
    }
    let now = SystemTime::now();
    let mut dirs_to_prune = Vec::new();
    let mut stack = vec![path.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let p = entry.path();
            let Ok(meta) = fs::symlink_metadata(&p) else {
                continue;
            };
            if is_reparse_or_symlink(&meta) {
                continue;
            }
            if meta.is_dir() {
                if is_protected_temp_dir(&p) {
                    continue;
                }
                dirs_to_prune.push(p.clone());
                stack.push(p);
            } else {
                if let Some(age) = min_age {
                    let modified = meta.modified().unwrap_or(now);
                    let elapsed = now.duration_since(modified).unwrap_or(Duration::ZERO);
                    if elapsed < age {
                        continue;
                    }
                }
                let len = meta.len();
                let removed = if fs::remove_file(&p).is_ok() {
                    true
                } else {
                    let mut perms = meta.permissions();
                    if perms.readonly() {
                        perms.set_readonly(false);
                        let _ = fs::set_permissions(&p, perms);
                        fs::remove_file(&p).is_ok()
                    } else {
                        false
                    }
                };
                if removed {
                    freed = freed.saturating_add(len);
                    deleted = deleted.saturating_add(1);
                } else {
                    skipped = skipped.saturating_add(1);
                }
            }
        }
    }
    for d in dirs_to_prune.into_iter().rev() {
        let _ = fs::remove_dir(&d);
    }
    (freed, deleted, skipped)
}

fn env_path(var: &str) -> Option<PathBuf> {
    std::env::var(var).ok().map(PathBuf::from)
}

fn build_category_paths(nvidia_age_days: u32) -> Vec<(String, String, String, Vec<PathBuf>, Option<Duration>, bool, bool)> {
    let age_dur = Some(Duration::from_secs(nvidia_age_days as u64 * 86400));
    let windir = env_path("WINDIR").unwrap_or_else(|| PathBuf::from(r"C:\Windows"));
    let program_data = env_path("PROGRAMDATA").unwrap_or_else(|| PathBuf::from(r"C:\ProgramData"));

    let mut temp_paths: Vec<PathBuf> = Vec::new();
    let mut push_unique_temp = |p: PathBuf| {
        let key = p.to_string_lossy().to_lowercase();
        if !temp_paths.iter().any(|x| x.to_string_lossy().to_lowercase() == key) {
            temp_paths.push(p);
        }
    };
    if let Some(t) = env_path("TEMP") {
        push_unique_temp(t);
    }
    push_unique_temp(windir.join("Temp"));

    let mut nvidia_old_paths = vec![
        PathBuf::from(r"C:\NVIDIA"),
        program_data.join("NVIDIA Corporation").join("Downloader"),
    ];
    if let Some(local) = env_path("LOCALAPPDATA") {
        nvidia_old_paths.push(local.join("NVIDIA").join("DXCache"));
        nvidia_old_paths.push(local.join("NVIDIA").join("GLCache"));
    }

    let mut app_cache_paths = Vec::new();
    if let Some(roaming) = env_path("APPDATA") {
        app_cache_paths.push(roaming.join("discord").join("Cache"));
        app_cache_paths.push(roaming.join("discord").join("Code Cache"));
        app_cache_paths.push(roaming.join("discord").join("GPUCache"));
    }
    if let Some(local) = env_path("LOCALAPPDATA") {
        app_cache_paths.push(local.join("Steam").join("htmlcache"));
        app_cache_paths.push(local.join("D3DSCache"));
    }

    let win_update_paths = vec![windir.join("SoftwareDistribution").join("Download")];

    vec![
        (
            "temp".to_string(),
            "Временные файлы Windows".to_string(),
            "Остатки установщиков, распаковки и временный мусор системы.".to_string(),
            temp_paths,
            None,
            true,
            false,
        ),
        (
            "nvidia-old".to_string(),
            format!("Старые файлы и кэш NVIDIA (старше {nvidia_age_days} дн.)"),
            "Устаревшие распакованные драйверы и старый кэш шейдеров, который больше не используется.".to_string(),
            nvidia_old_paths,
            age_dur,
            true,
            false,
        ),
        (
            "app-caches".to_string(),
            "Кэш Discord, Steam и графики".to_string(),
            "Накопленный кэш картинок и страниц внутри лаунчеров (программы пересоберут только нужное).".to_string(),
            app_cache_paths,
            None,
            true,
            false,
        ),
        (
            "recycle-bin".to_string(),
            "Корзина Windows".to_string(),
            "Окончательное удаление файлов, которые уже лежат в Корзине.".to_string(),
            Vec::new(),
            None,
            false,
            false,
        ),
        (
            "win-update".to_string(),
            "Кэш обновлений Windows".to_string(),
            "Скачанные файлы старых обновлений (требуются права администратора).".to_string(),
            win_update_paths,
            None,
            false,
            true,
        ),
    ]
}

#[cfg(windows)]
struct StaComGuard(bool);

#[cfg(windows)]
impl StaComGuard {
    fn new() -> Self {
        use windows::Win32::System::Com::{CoInitializeEx, COINIT_APARTMENTTHREADED};
        let hr = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
        Self(hr.is_ok())
    }
}

#[cfg(windows)]
impl Drop for StaComGuard {
    fn drop(&mut self) {
        if self.0 {
            use windows::Win32::System::Com::CoUninitialize;
            unsafe { CoUninitialize() };
        }
    }
}

#[cfg(windows)]
fn query_recycle_bin() -> (u64, u64) {
    use windows::Win32::UI::Shell::{SHQueryRecycleBinW, SHQUERYRBINFO};
    let _com = StaComGuard::new();
    let mut info = SHQUERYRBINFO {
        cbSize: std::mem::size_of::<SHQUERYRBINFO>() as u32,
        i64Size: 0,
        i64NumItems: 0,
    };
    unsafe {
        if SHQueryRecycleBinW(None, &mut info).is_ok() {
            return (info.i64Size.max(0) as u64, info.i64NumItems.max(0) as u64);
        }
    }
    (0, 0)
}

#[cfg(windows)]
fn empty_recycle_bin() -> bool {
    use windows::Win32::UI::Shell::{
        SHEmptyRecycleBinW, SHERB_NOCONFIRMATION, SHERB_NOPROGRESSUI, SHERB_NOSOUND,
    };
    let _com = StaComGuard::new();
    unsafe {
        SHEmptyRecycleBinW(
            None,
            None,
            SHERB_NOCONFIRMATION | SHERB_NOPROGRESSUI | SHERB_NOSOUND,
        )
        .is_ok()
    }
}

#[tauri::command]
pub async fn scan_cleaner(nvidia_age_days: u32) -> Vec<CleanerCategory> {
    tokio::task::spawn_blocking(move || {
        let defs = build_category_paths(nvidia_age_days);
        defs.into_iter()
            .map(
                |(id, title, description, paths, min_age, recommended, requires_admin)| {
                    if id == "recycle-bin" {
                        #[cfg(windows)]
                        let (sz, cnt) = query_recycle_bin();
                        #[cfg(not(windows))]
                        let (sz, cnt) = (0u64, 0u64);
                        return CleanerCategory {
                            id,
                            title,
                            description,
                            size_bytes: sz,
                            file_count: cnt,
                            recommended,
                            requires_admin,
                            age_filtered: false,
                        };
                    }

                    let mut total_sz = 0u64;
                    let mut total_cnt = 0u64;
                    for p in &paths {
                        let (s, c) = scan_dir_stats(p, min_age);
                        total_sz = total_sz.saturating_add(s);
                        total_cnt = total_cnt.saturating_add(c);
                    }
                    CleanerCategory {
                        id,
                        title,
                        description,
                        size_bytes: total_sz,
                        file_count: total_cnt,
                        recommended,
                        requires_admin,
                        age_filtered: min_age.is_some(),
                    }
                },
            )
            .collect()
    })
    .await
    .unwrap_or_default()
}

#[tauri::command]
pub async fn run_cleaner(category_ids: Vec<String>, nvidia_age_days: u32) -> CleanerResult {
    tokio::task::spawn_blocking(move || {
        let defs = build_category_paths(nvidia_age_days);
        let mut items = Vec::new();
        let mut total_freed = 0u64;
        let mut total_deleted = 0u64;

        for (id, title, _desc, paths, min_age, _rec, _admin) in defs {
            if !category_ids.contains(&id) {
                continue;
            }
            if id == "recycle-bin" {
                #[cfg(windows)]
                let (sz, cnt) = query_recycle_bin();
                #[cfg(not(windows))]
                let (sz, cnt) = (0u64, 0u64);

                #[cfg(windows)]
                let ok = if cnt > 0 { empty_recycle_bin() } else { true };
                #[cfg(not(windows))]
                let ok = true;

                let freed = if ok { sz } else { 0 };
                let deleted = if ok { cnt } else { 0 };
                let skipped = if ok { 0 } else { cnt };
                total_freed = total_freed.saturating_add(freed);
                total_deleted = total_deleted.saturating_add(deleted);
                items.push(CleanerReportItem {
                    id,
                    title,
                    freed_bytes: freed,
                    deleted_files: deleted,
                    skipped_files: skipped,
                });
                continue;
            }

            let mut cat_freed = 0u64;
            let mut cat_deleted = 0u64;
            let mut cat_skipped = 0u64;
            for p in &paths {
                let (f, d, s) = clean_dir_files(p, min_age);
                cat_freed = cat_freed.saturating_add(f);
                cat_deleted = cat_deleted.saturating_add(d);
                cat_skipped = cat_skipped.saturating_add(s);
            }
            total_freed = total_freed.saturating_add(cat_freed);
            total_deleted = total_deleted.saturating_add(cat_deleted);
            items.push(CleanerReportItem {
                id,
                title,
                freed_bytes: cat_freed,
                deleted_files: cat_deleted,
                skipped_files: cat_skipped,
            });
        }

        CleanerResult {
            total_freed_bytes: total_freed,
            total_deleted_files: total_deleted,
            items,
        }
    })
    .await
    .unwrap_or(CleanerResult {
        total_freed_bytes: 0,
        total_deleted_files: 0,
        items: Vec::new(),
    })
}

// ---------- Disk Space Analyzer («Что съело диск?») ----------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskUsageEntry {
    pub name: String,
    pub path: String,
    pub size_bytes: u64,
    pub is_dir: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskAnalysisResult {
    pub root_path: String,
    pub total_scanned_bytes: u64,
    pub top_folders: Vec<DiskUsageEntry>,
    pub largest_files: Vec<DiskUsageEntry>,
}

fn scan_folder_and_large_files(
    dir: &Path,
    large_files: &mut Vec<DiskUsageEntry>,
    depth: usize,
) -> u64 {
    if depth > 14 {
        return 0;
    }
    let mut total: u64 = 0;
    let Ok(entries) = fs::read_dir(dir) else {
        return 0;
    };
    for entry in entries.flatten() {
        let p = entry.path();
        let Ok(meta) = fs::symlink_metadata(&p) else {
            continue;
        };
        if is_reparse_or_symlink(&meta) {
            continue;
        }
        if meta.is_dir() {
            let name_lower = p
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("")
                .to_lowercase();
            if matches!(
                name_lower.as_str(),
                "$recycle.bin" | "system volume information" | "winsxs" | "documents and settings"
            ) {
                continue;
            }
            total = total.saturating_add(scan_folder_and_large_files(&p, large_files, depth + 1));
        } else {
            if is_cloud_placeholder(&meta) {
                continue;
            }
            let len = meta.len();
            total = total.saturating_add(len);
            if len >= 100 * 1024 * 1024 {
                large_files.push(DiskUsageEntry {
                    name: p
                        .file_name()
                        .and_then(|n| n.to_str())
                        .unwrap_or("Файл")
                        .to_string(),
                    path: p.to_string_lossy().to_string(),
                    size_bytes: len,
                    is_dir: false,
                });
            }
        }
    }
    total
}

#[tauri::command]
pub async fn analyze_disk_usage(root_path: String) -> Result<DiskAnalysisResult, String> {
    tokio::task::spawn_blocking(move || {
        let root = PathBuf::from(&root_path);
        if !root.exists() {
            return Err("Выбранный диск не найден.".to_string());
        }

        let mut candidate_dirs: Vec<PathBuf> = Vec::new();
        let mut large_files: Vec<DiskUsageEntry> = Vec::new();
        let mut total_scanned: u64 = 0;

        let expand_containers = [
            "users",
            "program files",
            "program files (x86)",
            "games",
            "игры",
        ];

        if let Ok(entries) = fs::read_dir(&root) {
            for entry in entries.flatten() {
                let p = entry.path();
                let Ok(meta) = fs::symlink_metadata(&p) else {
                    continue;
                };
                if is_reparse_or_symlink(&meta) {
                    continue;
                }
                if meta.is_dir() {
                    let name_lower = p
                        .file_name()
                        .and_then(|n| n.to_str())
                        .unwrap_or("")
                        .to_lowercase();
                    if matches!(
                        name_lower.as_str(),
                        "$recycle.bin" | "system volume information" | "documents and settings"
                    ) {
                        continue;
                    }
                    if expand_containers.contains(&name_lower.as_str()) {
                        if let Ok(sub_entries) = fs::read_dir(&p) {
                            for sub in sub_entries.flatten() {
                                let sp = sub.path();
                                if let Ok(sm) = fs::symlink_metadata(&sp) {
                                    if sm.is_dir() && !is_reparse_or_symlink(&sm) {
                                        let sub_name = sp
                                            .file_name()
                                            .and_then(|n| n.to_str())
                                            .unwrap_or("")
                                            .to_lowercase();
                                        if name_lower == "users"
                                            && !matches!(
                                                sub_name.as_str(),
                                                "public" | "default" | "default user" | "all users"
                                            )
                                        {
                                            // Expand active user's major folders (AppData, Downloads, Desktop, Videos, Documents)
                                            if let Ok(user_subs) = fs::read_dir(&sp) {
                                                for us in user_subs.flatten() {
                                                    let up = us.path();
                                                    if let Ok(um) = fs::symlink_metadata(&up) {
                                                        if um.is_dir() && !is_reparse_or_symlink(&um) {
                                                            candidate_dirs.push(up);
                                                        } else if um.is_file()
                                                            && !is_reparse_or_symlink(&um)
                                                            && !is_cloud_placeholder(&um)
                                                            && um.len() >= 100 * 1024 * 1024
                                                        {
                                                            let len = um.len();
                                                            total_scanned = total_scanned.saturating_add(len);
                                                            large_files.push(DiskUsageEntry {
                                                                name: up
                                                                    .file_name()
                                                                    .and_then(|n| n.to_str())
                                                                    .unwrap_or("Файл")
                                                                    .to_string(),
                                                                path: up.to_string_lossy().to_string(),
                                                                size_bytes: len,
                                                                is_dir: false,
                                                            });
                                                        }
                                                    }
                                                }
                                            }
                                        } else {
                                            candidate_dirs.push(sp);
                                        }
                                    } else if sm.is_file()
                                        && !is_reparse_or_symlink(&sm)
                                        && !is_cloud_placeholder(&sm)
                                        && sm.len() >= 100 * 1024 * 1024
                                    {
                                        let len = sm.len();
                                        total_scanned = total_scanned.saturating_add(len);
                                        large_files.push(DiskUsageEntry {
                                            name: sp
                                                .file_name()
                                                .and_then(|n| n.to_str())
                                                .unwrap_or("Файл")
                                                .to_string(),
                                            path: sp.to_string_lossy().to_string(),
                                            size_bytes: len,
                                            is_dir: false,
                                        });
                                    }
                                }
                            }
                        }
                    } else {
                        candidate_dirs.push(p);
                    }
                } else {
                    if is_cloud_placeholder(&meta) {
                        continue;
                    }
                    let len = meta.len();
                    total_scanned = total_scanned.saturating_add(len);
                    if len >= 100 * 1024 * 1024 {
                        large_files.push(DiskUsageEntry {
                            name: p
                                .file_name()
                                .and_then(|n| n.to_str())
                                .unwrap_or("Файл")
                                .to_string(),
                            path: p.to_string_lossy().to_string(),
                            size_bytes: len,
                            is_dir: false,
                        });
                    }
                }
            }
        }

        let mut folder_entries: Vec<DiskUsageEntry> = Vec::new();
        for dir in candidate_dirs {
            let sz = scan_folder_and_large_files(&dir, &mut large_files, 1);
            total_scanned = total_scanned.saturating_add(sz);
            if sz >= 50 * 1024 * 1024 {
                let display = dir
                    .strip_prefix(&root_path)
                    .ok()
                    .map(|rel| rel.to_string_lossy().trim_start_matches('\\').to_string())
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| dir.to_string_lossy().to_string());
                folder_entries.push(DiskUsageEntry {
                    name: display,
                    path: dir.to_string_lossy().to_string(),
                    size_bytes: sz,
                    is_dir: true,
                });
            }
        }

        folder_entries.sort_by(|a, b| b.size_bytes.cmp(&a.size_bytes));
        folder_entries.truncate(15);

        large_files.sort_by(|a, b| b.size_bytes.cmp(&a.size_bytes));
        large_files.truncate(15);

        Ok(DiskAnalysisResult {
            root_path,
            total_scanned_bytes: total_scanned,
            top_folders: folder_entries,
            largest_files: large_files,
        })
    })
    .await
    .map_err(|e| format!("Ошибка анализа диска: {e}"))?
}

#[tauri::command]
pub fn reveal_in_explorer(path: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if p.is_file() {
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            std::process::Command::new("explorer")
                .raw_arg(format!("/select,\"{path}\""))
                .spawn()
                .map_err(|e| format!("Не удалось открыть проводник: {e}"))?;
        }
        #[cfg(not(windows))]
        {
            std::process::Command::new("explorer")
                .args(["/select,", &path])
                .spawn()
                .map_err(|e| format!("Не удалось открыть проводник: {e}"))?;
        }
    } else {
        std::process::Command::new("explorer")
            .arg(&path)
            .spawn()
            .map_err(|e| format!("Не удалось открыть папку: {e}"))?;
    }
    Ok(())
}
