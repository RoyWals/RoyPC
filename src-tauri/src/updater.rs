use serde::{Deserialize, Serialize};
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tauri_plugin_updater::UpdaterExt;

const LATEST_JSON_URL: &str =
    "https://github.com/RoyWals/RoyPC/releases/latest/download/latest.json";
const GITHUB_LATEST_API: &str = "https://api.github.com/repos/RoyWals/RoyPC/releases/latest";

#[derive(Deserialize)]
struct LatestManifest {
    version: String,
    notes: Option<String>,
}

fn is_newer_version(latest: &str, current: &str) -> bool {
    match (semver::Version::parse(latest), semver::Version::parse(current)) {
        (Ok(lat), Ok(cur)) => lat > cur,
        _ => latest != current && !latest.is_empty(),
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateInfo {
    pub has_update: bool,
    pub current_version: String,
    pub latest_version: String,
    pub release_notes: String,
    pub release_url: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SelfUpdateProgress {
    pub stage: String,
    pub percent: Option<u8>,
    pub message: String,
}

#[derive(Deserialize)]
struct GhLatestRelease {
    tag_name: String,
    body: Option<String>,
    html_url: String,
}

#[tauri::command]
pub async fn check_app_update() -> Result<AppUpdateInfo, String> {
    let current = env!("CARGO_PKG_VERSION").to_string();
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(8))
        .user_agent("RoyPC/1.3")
        .build()
        .map_err(|e| format!("Ошибка сети: {e}"))?;

    // Primary: latest.json has no 60 req/hr GitHub REST API rate limit
    if let Ok(resp) = client.get(LATEST_JSON_URL).send().await {
        if resp.status().is_success() {
            if let Ok(manifest) = resp.json::<LatestManifest>().await {
                let clean_latest = manifest.version.trim_start_matches('v').to_string();
                let has_update = is_newer_version(&clean_latest, &current);
                return Ok(AppUpdateInfo {
                    has_update,
                    current_version: current,
                    latest_version: clean_latest.clone(),
                    release_notes: manifest.notes.unwrap_or_default(),
                    release_url: format!(
                        "https://github.com/RoyWals/RoyPC/releases/tag/v{clean_latest}"
                    ),
                });
            }
        }
    }

    // Fallback: GitHub Releases API
    let resp = client
        .get(GITHUB_LATEST_API)
        .send()
        .await
        .map_err(|_| "Не удалось проверить обновления на GitHub.".to_string())?;

    if resp.status().as_u16() == 404 {
        return Ok(AppUpdateInfo {
            has_update: false,
            current_version: current.clone(),
            latest_version: current,
            release_notes: String::new(),
            release_url: "https://github.com/RoyWals/RoyPC/releases".to_string(),
        });
    }

    if !resp.status().is_success() {
        return Err("Сервер обновлений временно недоступен.".to_string());
    }

    let rel: GhLatestRelease = resp
        .json()
        .await
        .map_err(|_| "Не удалось прочитать данные об обновлении.".to_string())?;

    let clean_latest = rel.tag_name.trim_start_matches('v').to_string();
    let has_update = is_newer_version(&clean_latest, &current);

    Ok(AppUpdateInfo {
        has_update,
        current_version: current,
        latest_version: clean_latest,
        release_notes: rel.body.unwrap_or_default(),
        release_url: rel.html_url,
    })
}

#[tauri::command]
pub async fn install_app_update(app: AppHandle) -> Result<(), String> {
    let _ = app.emit(
        "self-update-progress",
        SelfUpdateProgress {
            stage: "checking".to_string(),
            percent: Some(10),
            message: "Подключение к GitHub Releases...".to_string(),
        },
    );

    let updater = app
        .updater()
        .map_err(|e| format!("Не удалось инициализировать обновление: {e}"))?;

    let Some(update) = updater
        .check()
        .await
        .map_err(|e| format!("Не удалось загрузить обновление: {e}"))?
    else {
        let _ = app.emit(
            "self-update-progress",
            SelfUpdateProgress {
                stage: "done".to_string(),
                percent: Some(100),
                message: "У вас уже установлена последняя версия.".to_string(),
            },
        );
        return Ok(());
    };

    let mut downloaded: usize = 0;
    let app_clone = app.clone();
    let app_finish = app.clone();

    update
        .download_and_install(
            move |chunk_length, content_length| {
                downloaded = downloaded.saturating_add(chunk_length);
                let pct = content_length
                    .filter(|t| *t > 0)
                    .map(|t| ((downloaded as u64 * 85) / t).min(85) as u8 + 10);
                let _ = app_clone.emit(
                    "self-update-progress",
                    SelfUpdateProgress {
                        stage: "downloading".to_string(),
                        percent: pct,
                        message: "Скачивание новой версии RoyPC...".to_string(),
                    },
                );
            },
            move || {
                let _ = app_finish.emit(
                    "self-update-progress",
                    SelfUpdateProgress {
                        stage: "installing".to_string(),
                        percent: Some(98),
                        message: "Установка и перезапуск...".to_string(),
                    },
                );
            },
        )
        .await
        .map_err(|e| format!("Ошибка при обновлении: {e}"))?;

    crate::cleanup_on_exit();
    app.restart();
}
