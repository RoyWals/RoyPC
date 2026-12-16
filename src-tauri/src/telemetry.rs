use once_cell::sync::OnceCell;
use serde::Serialize;
use std::time::Duration;
use sysinfo::{Disks, Networks, ProcessesToUpdate, System};
use tauri::{AppHandle, Emitter, Manager};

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
pub struct ProcessItem {
    pub pid: u32,
    pub name: String,
    pub cpu_percent: f32,
    pub memory_mb: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskItem {
    pub name: String,
    pub mount_point: String,
    pub total_gb: f64,
    pub free_gb: f64,
    pub used_percent: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TelemetrySnapshot {
    pub cpu_percent: f32,
    pub cpu_cores: Vec<f32>,
    pub cpu_temp_c: Option<f32>,
    pub gpu_percent: Option<f32>,
    pub gpu_temp_c: Option<f32>,
    pub gpu_vram_used_mb: Option<f64>,
    pub gpu_vram_total_mb: Option<f64>,
    pub ram_used_gb: f64,
    pub ram_total_gb: f64,
    pub ram_percent: f32,
    pub net_down_kbps: f64,
    pub net_up_kbps: f64,
    pub disks: Vec<DiskItem>,
    pub top_processes: Vec<ProcessItem>,
    pub uptime_seconds: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemSpecs {
    pub cpu_name: String,
    pub cpu_physical_cores: usize,
    pub cpu_logical_threads: usize,
    pub gpu_name: String,
    pub gpu_vram_gb: Option<f64>,
    pub ram_total_gb: f64,
    pub os_name: String,
    pub host_name: String,
    pub disks: Vec<DiskItem>,
    pub uptime_seconds: u64,
    pub is_admin: bool,
}

static CACHED_GPU_NAME: OnceCell<(String, Option<f64>)> = OnceCell::new();

fn detect_gpu_static() -> (String, Option<f64>) {
    CACHED_GPU_NAME
        .get_or_init(|| {
            if let Ok(out) = silent_command("nvidia-smi")
                .args(["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"])
                .output()
            {
                if out.status.success() {
                    let line = String::from_utf8_lossy(&out.stdout)
                        .lines()
                        .next()
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    if !line.is_empty() {
                        let parts: Vec<&str> = line.split(',').map(|s| s.trim()).collect();
                        let name = parts.first().copied().unwrap_or("NVIDIA GPU").to_string();
                        let vram = parts
                            .get(1)
                            .and_then(|v| v.parse::<f64>().ok())
                            .map(|mb| (mb / 1024.0 * 10.0).round() / 10.0);
                        return (name, vram);
                    }
                }
            }

            #[cfg(windows)]
            {
                use winreg::enums::{HKEY_LOCAL_MACHINE, KEY_READ};
                use winreg::RegKey;
                if let Ok(key) = RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey_with_flags(
                    r"SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002b10318}\0000",
                    KEY_READ,
                ) {
                    if let Ok(desc) = key.get_value::<String, _>("DriverDesc") {
                        let trimmed = desc.trim().to_string();
                        if !trimmed.is_empty() {
                            return (trimmed, None);
                        }
                    }
                }
            }

            ("Видеоадаптер Windows".to_string(), None)
        })
        .clone()
}

fn query_nvidia_live() -> (Option<f32>, Option<f32>, Option<f64>, Option<f64>) {
    if let Ok(out) = silent_command("nvidia-smi")
        .args([
            "--query-gpu=utilization.gpu,temperature.gpu,memory.used,memory.total",
            "--format=csv,noheader,nounits",
        ])
        .output()
    {
        if out.status.success() {
            let text = String::from_utf8_lossy(&out.stdout);
            if let Some(line) = text.lines().next() {
                let p: Vec<&str> = line.split(',').map(|s| s.trim()).collect();
                if p.len() >= 4 {
                    return (
                        p[0].parse::<f32>().ok(),
                        p[1].parse::<f32>().ok(),
                        p[2].parse::<f64>().ok(),
                        p[3].parse::<f64>().ok(),
                    );
                }
            }
        }
    }
    (None, None, None, None)
}

pub fn is_virtual_network_iface(name: &str) -> bool {
    let lower = name.to_lowercase();
    [
        "loopback",
        "wintun",
        "wireguard",
        "utun",
        "tun",
        "tap",
        "amnezia",
        "happ",
        "incy",
        "sing-box",
        "xray",
        "vethernet",
        "wsl",
        "tailscale",
        "zerotier",
        "radmin",
        "hyper-v",
        "vmware",
        "virtualbox",
    ]
    .iter()
    .any(|k| lower.contains(k))
}

pub fn spawn_telemetry_loop(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut sys = System::new_all();
        let mut disks = Disks::new_with_refreshed_list();
        let mut networks = Networks::new_with_refreshed_list();
        let mut tick_count: u64 = 0;

        loop {
            tokio::time::sleep(Duration::from_millis(1200)).await;

            let any_visible = ["main", "overlay", "hud"].iter().any(|label| {
                app.get_webview_window(label)
                    .and_then(|w| w.is_visible().ok())
                    .unwrap_or(false)
            });

            if !any_visible {
                continue;
            }

            sys.refresh_cpu_usage();
            sys.refresh_memory();
            sys.refresh_processes(ProcessesToUpdate::All, true);
            networks.refresh(true);
            if tick_count % 5 == 0 {
                disks.refresh(true);
            }
            tick_count = tick_count.wrapping_add(1);

            let cpu_percent = sys.global_cpu_usage();
            let cpu_cores: Vec<f32> = sys.cpus().iter().map(|c| c.cpu_usage()).collect();
            let ram_total_gb = sys.total_memory() as f64 / 1024.0 / 1024.0 / 1024.0;
            let ram_used_gb = sys.used_memory() as f64 / 1024.0 / 1024.0 / 1024.0;
            let ram_percent = if ram_total_gb > 0.0 {
                ((ram_used_gb / ram_total_gb) * 100.0) as f32
            } else {
                0.0
            };

            let mut down_bytes: u64 = 0;
            let mut up_bytes: u64 = 0;
            let mut phys_count: usize = 0;
            for (name, data) in &networks {
                if !is_virtual_network_iface(name) {
                    down_bytes = down_bytes.saturating_add(data.received());
                    up_bytes = up_bytes.saturating_add(data.transmitted());
                    phys_count += 1;
                }
            }
            if phys_count == 0 {
                for (_name, data) in &networks {
                    down_bytes = down_bytes.saturating_add(data.received());
                    up_bytes = up_bytes.saturating_add(data.transmitted());
                }
            }
            // Interval is 1.2s
            let net_down_kbps = (down_bytes as f64 / 1024.0) / 1.2;
            let net_up_kbps = (up_bytes as f64 / 1024.0) / 1.2;

            let disk_items: Vec<DiskItem> = disks
                .iter()
                .filter(|d| d.total_space() > 0)
                .map(|d| {
                    let total = d.total_space() as f64 / 1024.0 / 1024.0 / 1024.0;
                    let free = d.available_space() as f64 / 1024.0 / 1024.0 / 1024.0;
                    let used_pct = if total > 0.0 {
                        ((total - free) / total) * 100.0
                    } else {
                        0.0
                    };
                    DiskItem {
                        name: d.name().to_string_lossy().to_string(),
                        mount_point: d.mount_point().to_string_lossy().to_string(),
                        total_gb: (total * 10.0).round() / 10.0,
                        free_gb: (free * 10.0).round() / 10.0,
                        used_percent: (used_pct * 10.0).round() / 10.0,
                    }
                })
                .collect();

            let self_pid = std::process::id();
            let protected_names = [
                "system",
                "registry",
                "idle",
                "memory compression",
                "smss.exe",
                "csrss.exe",
                "wininit.exe",
                "winlogon.exe",
                "services.exe",
                "lsass.exe",
                "svchost.exe",
                "dwm.exe",
                "explorer.exe",
                "fontdrvhost.exe",
                "audiodg.exe",
                "conhost.exe",
                "searchhost.exe",
                "startmenuexperiencehost.exe",
                "textinputhost.exe",
                "sihost.exe",
                "taskhostw.exe",
                "ctfmon.exe",
                "runtimebroker.exe",
                "roypc.exe",
            ];

            let logical_cpus = sys.cpus().len().max(1) as f32;
            let mut procs: Vec<ProcessItem> = sys
                .processes()
                .iter()
                .filter(|(pid, p)| {
                    if pid.as_u32() == self_pid || p.memory() <= 5 * 1024 * 1024 {
                        return false;
                    }
                    let lower = p.name().to_string_lossy().to_lowercase();
                    !protected_names.contains(&lower.as_str())
                })
                .map(|(pid, p)| ProcessItem {
                    pid: pid.as_u32(),
                    name: p.name().to_string_lossy().to_string(),
                    cpu_percent: ((p.cpu_usage() / logical_cpus) * 10.0).round() / 10.0,
                    memory_mb: ((p.memory() as f64 / 1024.0 / 1024.0) * 10.0).round() / 10.0,
                })
                .collect();
            procs.sort_by(|a, b| {
                b.cpu_percent
                    .partial_cmp(&a.cpu_percent)
                    .unwrap_or(std::cmp::Ordering::Equal)
                    .then_with(|| {
                        b.memory_mb
                            .partial_cmp(&a.memory_mb)
                            .unwrap_or(std::cmp::Ordering::Equal)
                    })
            });
            procs.truncate(40);

            let (gpu_percent, gpu_temp_c, gpu_vram_used_mb, gpu_vram_total_mb) =
                query_nvidia_live();

            let snapshot = TelemetrySnapshot {
                cpu_percent: (cpu_percent * 10.0).round() / 10.0,
                cpu_cores,
                cpu_temp_c: None,
                gpu_percent,
                gpu_temp_c,
                gpu_vram_used_mb,
                gpu_vram_total_mb,
                ram_used_gb: (ram_used_gb * 10.0).round() / 10.0,
                ram_total_gb: (ram_total_gb * 10.0).round() / 10.0,
                ram_percent: (ram_percent * 10.0).round() / 10.0,
                net_down_kbps: (net_down_kbps * 10.0).round() / 10.0,
                net_up_kbps: (net_up_kbps * 10.0).round() / 10.0,
                disks: disk_items,
                top_processes: procs,
                uptime_seconds: System::uptime(),
            };

            let _ = app.emit("telemetry-tick", &snapshot);
        }
    });
}

#[tauri::command]
pub fn get_system_specs() -> SystemSpecs {
    let mut sys = System::new_all();
    sys.refresh_cpu_all();
    sys.refresh_memory();
    let disks = Disks::new_with_refreshed_list();

    let cpu_name = sys
        .cpus()
        .first()
        .map(|c| c.brand().trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Процессор".to_string());

    let (gpu_name, gpu_vram_gb) = detect_gpu_static();
    let ram_total_gb = (sys.total_memory() as f64 / 1024.0 / 1024.0 / 1024.0 * 10.0).round() / 10.0;

    let disk_items: Vec<DiskItem> = disks
        .iter()
        .filter(|d| d.total_space() > 0)
        .map(|d| {
            let total = d.total_space() as f64 / 1024.0 / 1024.0 / 1024.0;
            let free = d.available_space() as f64 / 1024.0 / 1024.0 / 1024.0;
            let used_pct = if total > 0.0 {
                ((total - free) / total) * 100.0
            } else {
                0.0
            };
            DiskItem {
                name: d.name().to_string_lossy().to_string(),
                mount_point: d.mount_point().to_string_lossy().to_string(),
                total_gb: (total * 10.0).round() / 10.0,
                free_gb: (free * 10.0).round() / 10.0,
                used_percent: (used_pct * 10.0).round() / 10.0,
            }
        })
        .collect();

    SystemSpecs {
        cpu_name,
        cpu_physical_cores: sys.physical_core_count().unwrap_or(0),
        cpu_logical_threads: sys.cpus().len(),
        gpu_name,
        gpu_vram_gb,
        ram_total_gb,
        os_name: System::long_os_version().unwrap_or_else(|| "Windows".to_string()),
        host_name: System::host_name().unwrap_or_else(|| "Мой ПК".to_string()),
        disks: disk_items,
        uptime_seconds: System::uptime(),
        is_admin: crate::system_tools::check_is_elevated(),
    }
}

#[tauri::command]
pub fn kill_process(pid: u32) -> Result<(), String> {
    let mut sys = System::new();
    sys.refresh_processes(ProcessesToUpdate::All, true);
    if let Some(proc_info) = sys.process(sysinfo::Pid::from_u32(pid)) {
        if proc_info.kill() {
            Ok(())
        } else {
            Err("Не удалось завершить процесс. Возможно, нужны права администратора.".to_string())
        }
    } else {
        Err("Процесс уже завершён.".to_string())
    }
}
