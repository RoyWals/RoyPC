use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioSessionItem {
    pub pid: u32,
    pub name: String,
    pub volume: u8,
    pub muted: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioOverview {
    pub master_volume: u8,
    pub master_muted: bool,
    pub sessions: Vec<AudioSessionItem>,
}

#[cfg(windows)]
mod win_audio {
    use super::*;
    use std::collections::HashMap;
    use sysinfo::{ProcessesToUpdate, System};
    use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
    use windows::Win32::Media::Audio::{
        eMultimedia, eRender, AudioSessionStateActive, AudioSessionStateExpired,
        IAudioSessionControl2, IAudioSessionEnumerator, IAudioSessionManager2, IMMDeviceEnumerator,
        ISimpleAudioVolume, MMDeviceEnumerator,
    };
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED,
    };
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP,
        VK_MEDIA_NEXT_TRACK, VK_MEDIA_PLAY_PAUSE, VK_MEDIA_PREV_TRACK,
    };
    use windows::core::Interface;

    struct ComGuard {
        should_uninit: bool,
    }
    impl ComGuard {
        fn new() -> Self {
            let ok = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED).is_ok() };
            Self { should_uninit: ok }
        }
    }
    impl Drop for ComGuard {
        fn drop(&mut self) {
            if self.should_uninit {
                unsafe {
                    CoUninitialize();
                }
            }
        }
    }

    fn clean_process_name(raw: &str) -> String {
        let base = raw.strip_suffix(".exe").unwrap_or(raw);
        let mut chars = base.chars();
        match chars.next() {
            Some(c) => format!("{}{}", c.to_uppercase(), chars.as_str()),
            None => "Приложение".to_string(),
        }
    }

    pub fn get_overview() -> Result<AudioOverview, String> {
        let _com = ComGuard::new();
        let mut sys = System::new();
        sys.refresh_processes(ProcessesToUpdate::All, true);
        let mut proc_names: HashMap<u32, String> = HashMap::new();
        for (pid, p) in sys.processes() {
            proc_names.insert(pid.as_u32(), p.name().to_string_lossy().to_string());
        }

        unsafe {
            let enumerator: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                    .map_err(|e| format!("Audio init error: {e}"))?;
            let device = enumerator
                .GetDefaultAudioEndpoint(eRender, eMultimedia)
                .map_err(|e| format!("No default audio device: {e}"))?;

            let endpoint: IAudioEndpointVolume = device
                .Activate(CLSCTX_ALL, None)
                .map_err(|e| format!("Endpoint error: {e}"))?;

            let master_vol_f = endpoint.GetMasterVolumeLevelScalar().unwrap_or(1.0);
            let master_muted = endpoint.GetMute().map(|b| b.as_bool()).unwrap_or(false);

            let manager: IAudioSessionManager2 = device
                .Activate(CLSCTX_ALL, None)
                .map_err(|e| format!("Session manager error: {e}"))?;
            let session_enum: IAudioSessionEnumerator = manager
                .GetSessionEnumerator()
                .map_err(|e| format!("Enumerator error: {e}"))?;

            let count = session_enum.GetCount().unwrap_or(0);
            let mut merged: HashMap<u32, (bool, AudioSessionItem)> = HashMap::new();

            for i in 0..count {
                let Ok(ctrl) = session_enum.GetSession(i) else {
                    continue;
                };
                let state = ctrl.GetState().ok();
                if state == Some(AudioSessionStateExpired) {
                    continue;
                }
                let is_active = state == Some(AudioSessionStateActive);
                let Ok(ctrl2) = ctrl.cast::<IAudioSessionControl2>() else {
                    continue;
                };
                let pid = ctrl2.GetProcessId().unwrap_or(0);
                if pid == 0 {
                    continue;
                }
                let Ok(simple_vol) = ctrl.cast::<ISimpleAudioVolume>() else {
                    continue;
                };
                let vol = (simple_vol.GetMasterVolume().unwrap_or(1.0) * 100.0).round() as u8;
                let muted = simple_vol.GetMute().map(|b| b.as_bool()).unwrap_or(false);

                let raw_name = proc_names
                    .get(&pid)
                    .cloned()
                    .unwrap_or_else(|| "Приложение".to_string());
                let display = clean_process_name(&raw_name);

                let item = AudioSessionItem {
                    pid,
                    name: display,
                    volume: vol,
                    muted,
                };
                match merged.get(&pid) {
                    Some((prev_active, _)) if *prev_active || !is_active => {}
                    _ => {
                        merged.insert(pid, (is_active, item));
                    }
                }
            }

            let mut sessions: Vec<AudioSessionItem> =
                merged.into_values().map(|(_, item)| item).collect();
            sessions.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));

            Ok(AudioOverview {
                master_volume: (master_vol_f * 100.0).round() as u8,
                master_muted,
                sessions,
            })
        }
    }

    pub fn set_master(level: u8, muted: bool) -> Result<(), String> {
        let _com = ComGuard::new();
        let scalar = (level.min(100) as f32) / 100.0;
        unsafe {
            let enumerator: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                    .map_err(|e| format!("Audio error: {e}"))?;
            let device = enumerator
                .GetDefaultAudioEndpoint(eRender, eMultimedia)
                .map_err(|e| format!("Device error: {e}"))?;
            let endpoint: IAudioEndpointVolume = device
                .Activate(CLSCTX_ALL, None)
                .map_err(|e| format!("Endpoint error: {e}"))?;
            let _ = endpoint.SetMasterVolumeLevelScalar(scalar, std::ptr::null());
            let _ = endpoint.SetMute(muted, std::ptr::null());
        }
        Ok(())
    }

    pub fn set_app(pid: u32, level: u8, muted: bool) -> Result<(), String> {
        let _com = ComGuard::new();
        let scalar = (level.min(100) as f32) / 100.0;
        unsafe {
            let enumerator: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                    .map_err(|e| format!("Audio error: {e}"))?;
            let device = enumerator
                .GetDefaultAudioEndpoint(eRender, eMultimedia)
                .map_err(|e| format!("Device error: {e}"))?;
            let manager: IAudioSessionManager2 = device
                .Activate(CLSCTX_ALL, None)
                .map_err(|e| format!("Session manager error: {e}"))?;
            let session_enum: IAudioSessionEnumerator = manager
                .GetSessionEnumerator()
                .map_err(|e| format!("Enumerator error: {e}"))?;
            let count = session_enum.GetCount().unwrap_or(0);
            for i in 0..count {
                if let Ok(ctrl) = session_enum.GetSession(i) {
                    if let Ok(ctrl2) = ctrl.cast::<IAudioSessionControl2>() {
                        if ctrl2.GetProcessId().unwrap_or(0) == pid {
                            if let Ok(simple_vol) = ctrl.cast::<ISimpleAudioVolume>() {
                                let _ = simple_vol.SetMasterVolume(scalar, std::ptr::null());
                                let _ = simple_vol.SetMute(muted, std::ptr::null());
                            }
                        }
                    }
                }
            }
        }
        Ok(())
    }

    pub fn send_media_key(action: &str) {
        let vk = match action {
            "next" => VK_MEDIA_NEXT_TRACK,
            "prev" => VK_MEDIA_PREV_TRACK,
            _ => VK_MEDIA_PLAY_PAUSE,
        };
        let inputs = [
            INPUT {
                r#type: INPUT_KEYBOARD,
                Anonymous: INPUT_0 {
                    ki: KEYBDINPUT {
                        wVk: vk,
                        wScan: 0,
                        dwFlags: Default::default(),
                        time: 0,
                        dwExtraInfo: 0,
                    },
                },
            },
            INPUT {
                r#type: INPUT_KEYBOARD,
                Anonymous: INPUT_0 {
                    ki: KEYBDINPUT {
                        wVk: vk,
                        wScan: 0,
                        dwFlags: KEYEVENTF_KEYUP,
                        time: 0,
                        dwExtraInfo: 0,
                    },
                },
            },
        ];
        unsafe {
            let _ = SendInput(&inputs, std::mem::size_of::<INPUT>() as i32);
        }
    }
}

#[tauri::command]
pub fn get_audio_sessions() -> Result<AudioOverview, String> {
    #[cfg(windows)]
    {
        win_audio::get_overview()
    }
    #[cfg(not(windows))]
    {
        Ok(AudioOverview {
            master_volume: 100,
            master_muted: false,
            sessions: Vec::new(),
        })
    }
}

#[tauri::command]
pub fn set_master_volume(level: u8, muted: bool) -> Result<(), String> {
    #[cfg(windows)]
    {
        win_audio::set_master(level, muted)
    }
    #[cfg(not(windows))]
    {
        let _ = (level, muted);
        Ok(())
    }
}

#[tauri::command]
pub fn set_app_volume(pid: u32, level: u8, muted: bool) -> Result<(), String> {
    #[cfg(windows)]
    {
        win_audio::set_app(pid, level, muted)
    }
    #[cfg(not(windows))]
    {
        let _ = (pid, level, muted);
        Ok(())
    }
}

#[tauri::command]
pub fn media_control(action: String) {
    #[cfg(windows)]
    win_audio::send_media_key(&action);
}
