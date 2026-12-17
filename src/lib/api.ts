import { invoke } from '@tauri-apps/api/core';
import { listen, UnlistenFn } from '@tauri-apps/api/event';
import { openUrl } from '@tauri-apps/plugin-opener';
import { getVersion } from '@tauri-apps/api/app';
import { getCurrentWindow } from '@tauri-apps/api/window';

export interface AppSettings {
  showIntroOnStart: boolean;
  introSoundEnabled: boolean;
  minimizeToTray: boolean;
  startWithWindows: boolean;
  startMinimizedOnAutostart: boolean;
  hotkeyMain: string;
  hotkeyOverlay: string;
  hotkeyHud: string;
  hotkeyBorderless: string;
  overlaySide: 'left' | 'right';
  hudCorner: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
  hudOpacity: number;
  hudShowCpu: boolean;
  hudShowGpu: boolean;
  hudShowTemp: boolean;
  hudShowRam: boolean;
  hudShowNet: boolean;
  gameModeAppsToClose: string[];
  nvidiaCleanupDays: number;
  healthAlertsEnabled: boolean;
  alertGpuTempC: number;
  alertLowDiskGb: number;
}

export interface CatalogApp {
  id: string;
  name: string;
  category: string;
  description: string;
  publisher: string;
  website: string;
  installType: string;
  wingetId?: string;
  githubRepo?: string;
  assetPattern?: string;
  downloadUrl?: string;
  detectNames: string[];
  accentColor: string;
  iconText: string;
}

export interface CatalogPayload {
  version: number;
  updatedAt: string;
  apps: CatalogApp[];
}

export interface AppStatusInfo {
  id: string;
  installed: boolean;
  installedVersion?: string;
  availableVersion?: string;
  hasUpdate: boolean;
}

export interface AppActionProgress {
  appId: string;
  stage: 'downloading' | 'installing' | 'working' | 'done' | 'error';
  percent?: number;
  message: string;
  error?: string;
  vpnHint: boolean;
}

export interface ProcessItem {
  pid: number;
  name: string;
  cpuPercent: number;
  memoryMb: number;
}

export interface DiskItem {
  name: string;
  mountPoint: string;
  totalGb: number;
  freeGb: number;
  usedPercent: number;
}

export interface TelemetrySnapshot {
  cpuPercent: number;
  cpuCores: number[];
  cpuTempC?: number;
  gpuPercent?: number;
  gpuTempC?: number;
  gpuVramUsedMb?: number;
  gpuVramTotalMb?: number;
  ramUsedGb: number;
  ramTotalGb: number;
  ramPercent: number;
  netDownKbps: number;
  netUpKbps: number;
  disks: DiskItem[];
  topProcesses: ProcessItem[];
  uptimeSeconds: number;
}

export interface SystemSpecs {
  cpuName: string;
  cpuPhysicalCores: number;
  cpuLogicalThreads: number;
  gpuName: string;
  gpuVramGb?: number;
  ramTotalGb: number;
  osName: string;
  hostName: string;
  disks: DiskItem[];
  uptimeSeconds: number;
  isAdmin: boolean;
}

export interface AudioSessionItem {
  pid: number;
  name: string;
  volume: number;
  muted: boolean;
}

export interface AudioOverview {
  masterVolume: number;
  masterMuted: boolean;
  sessions: AudioSessionItem[];
}

export interface CleanerCategory {
  id: string;
  title: string;
  description: string;
  sizeBytes: number;
  fileCount: number;
  recommended: boolean;
  requiresAdmin: boolean;
  ageFiltered: boolean;
}

export interface CleanerReportItem {
  id: string;
  title: string;
  freedBytes: number;
  deletedFiles: number;
  skippedFiles: number;
}

export interface CleanerResult {
  totalFreedBytes: number;
  totalDeletedFiles: number;
  items: CleanerReportItem[];
}

export interface StartupItem {
  id: string;
  name: string;
  command: string;
  enabled: boolean;
}

export interface GameModeStatus {
  active: boolean;
  closedApps: string[];
  powerSwitched?: boolean;
  summary?: string;
}

export interface PingTargetResult {
  label: string;
  region: string;
  host: string;
  latencyMs?: number;
  reachable: boolean;
}

export interface PingCheckReport {
  targets: PingTargetResult[];
  summary: string;
}

export interface AppUpdateInfo {
  hasUpdate: boolean;
  currentVersion: string;
  latestVersion: string;
  releaseNotes: string;
  releaseUrl: string;
}

export interface SelfUpdateProgress {
  stage: string;
  percent?: number;
  message: string;
}

export interface GameCollection {
  id: string;
  name: string;
  gameIds: string[];
}

export interface CustomGameEntry {
  id: string;
  name: string;
  exePath: string;
  coverUrl?: string;
  args?: string;
}

export interface RobloxPlaceEntry {
  id: string;
  name: string;
  placeId: string;
  coverUrl?: string;
}

export interface MinecraftClient {
  id: string;
  name: string;
  exePath: string;
  source: string;
}

export interface LibraryUserData {
  collections: GameCollection[];
  favorites: string[];
  customGames: CustomGameEntry[];
  robloxPlaces: RobloxPlaceEntry[];
  customMinecraftClients: MinecraftClient[];
  defaultMinecraftClientId?: string;
  steamProfileOverride?: string;
  autoGameModeOnLaunch: boolean;
  localPlaytimeSeconds?: Record<string, number>;
}

export interface GameItem {
  id: string;
  name: string;
  platform: 'steam' | 'epic' | 'battlenet' | 'minecraft' | 'roblox' | 'custom';
  installed: boolean;
  coverUrl?: string;
  heroUrl?: string;
  sizeBytes?: number;
  playtimeHours?: number;
  launchTarget: string;
  installTarget?: string;
  uninstallTarget?: string;
  canUninstall: boolean;
  minecraftClients: MinecraftClient[];
  defaultMinecraftId?: string;
}

export interface GameLibraryResponse {
  games: GameItem[];
  userData: LibraryUserData;
  steamDetectedId?: string;
  steamProfilePrivate: boolean;
}

export interface GamingNote {
  id: string;
  title: string;
  content: string;
  updatedAt: number;
}

export interface ShutdownTimerState {
  active: boolean;
  mode: 'countdown' | 'download_finish' | 'none';
  remainingSeconds: number;
  lowSpeedSeconds: number;
  thresholdKbps: number;
  currentDownKbps: number;
  shuttingDown?: boolean;
}

export interface DiskUsageEntry {
  name: string;
  path: string;
  sizeBytes: number;
  isDir: boolean;
}

export interface DiskAnalysisResult {
  rootPath: string;
  totalScannedBytes: number;
  topFolders: DiskUsageEntry[];
  largestFiles: DiskUsageEntry[];
}

export const isTauriEnv = (): boolean =>
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export const api = {
  getSettings: () => invoke<AppSettings>('get_settings'),
  saveSettings: (newSettings: AppSettings) =>
    invoke<AppSettings>('save_settings', { newSettings }),
  setHotkeysPaused: (paused: boolean) =>
    invoke<void>('set_hotkeys_paused', { paused }),

  getCatalog: () => invoke<CatalogPayload>('get_catalog'),
  scanInstalledAndUpdates: () =>
    invoke<AppStatusInfo[]>('scan_installed_and_updates'),
  installApp: (appId: string) => invoke<void>('install_app', { appId }),
  updateApp: (appId: string) => invoke<void>('update_app', { appId }),
  updateAllApps: (appIds: string[]) =>
    invoke<number>('update_all_apps', { appIds }),
  uninstallApp: (appId: string) => invoke<void>('uninstall_app', { appId }),
  cancelActiveAppAction: () => invoke<void>('cancel_active_app_action'),
  openDownloadsFolder: () => invoke<void>('open_downloads_folder'),
  wasStartedMinimized: () => invoke<boolean>('was_started_minimized'),
  getAppVersion: async () => {
    try {
      return await getVersion();
    } catch {
      return '1.3.1';
    }
  },

  getSystemSpecs: () => invoke<SystemSpecs>('get_system_specs'),
  killProcess: (pid: number) => invoke<void>('kill_process', { pid }),

  getAudioSessions: () => invoke<AudioOverview>('get_audio_sessions'),
  setMasterVolume: (level: number, muted: boolean) =>
    invoke<void>('set_master_volume', { level, muted }),
  setAppVolume: (pid: number, level: number, muted: boolean) =>
    invoke<void>('set_app_volume', { pid, level, muted }),
  mediaControl: (action: 'play_pause' | 'next' | 'prev') =>
    invoke<void>('media_control', { action }),

  scanCleaner: (nvidiaAgeDays: number) =>
    invoke<CleanerCategory[]>('scan_cleaner', { nvidiaAgeDays }),
  runCleaner: (categoryIds: string[], nvidiaAgeDays: number) =>
    invoke<CleanerResult>('run_cleaner', { categoryIds, nvidiaAgeDays }),

  isElevated: () => invoke<boolean>('is_elevated'),
  restartAsAdmin: () => invoke<void>('restart_as_admin'),
  getStartupItems: () => invoke<StartupItem[]>('get_startup_items'),
  toggleStartupItem: (id: string, enabled: boolean) =>
    invoke<void>('toggle_startup_item', { id, enabled }),
  getGameModeState: () => invoke<GameModeStatus>('get_game_mode_state'),
  setGameMode: (enabled: boolean) =>
    invoke<GameModeStatus>('set_game_mode', { enabled }),
  runPingCheck: () => invoke<PingCheckReport>('run_ping_check'),
  flushNetwork: () => invoke<string>('flush_network'),

  checkAppUpdate: () => invoke<AppUpdateInfo>('check_app_update'),
  installAppUpdate: () => invoke<void>('install_app_update'),

  scanGameLibrary: () => invoke<GameLibraryResponse>('scan_game_library'),
  launchGame: (target: string, minecraftClientPath?: string) =>
    invoke<void>('launch_game', { target, minecraftClientPath }),
  installLibraryGame: (target: string) =>
    invoke<void>('install_library_game', { target }),
  uninstallLibraryGame: (platform: string, target: string) =>
    invoke<void>('uninstall_library_game', { platform, target }),
  saveLibraryUserData: (data: LibraryUserData) =>
    invoke<LibraryUserData>('save_library_user_data', { data }),
  getFavoriteGames: () => invoke<GameItem[]>('get_favorite_games'),
  pickExeFile: () => invoke<string | null>('pick_exe_file'),

  getGamingNotes: () => invoke<GamingNote[]>('get_gaming_notes'),
  saveGamingNotes: (notes: GamingNote[]) =>
    invoke<GamingNote[]>('save_gaming_notes', { notes }),

  toggleBorderlessWindow: () => invoke<string>('toggle_foreground_borderless'),

  getShutdownTimer: () => invoke<ShutdownTimerState>('get_shutdown_timer'),
  startShutdownCountdown: (minutes: number) =>
    invoke<ShutdownTimerState>('start_shutdown_countdown', { minutes }),
  startShutdownOnDownloadDone: (thresholdKbps?: number) =>
    invoke<ShutdownTimerState>('start_shutdown_on_download_done', {
      thresholdKbps,
    }),
  cancelShutdownTimer: () =>
    invoke<ShutdownTimerState>('cancel_shutdown_timer'),

  analyzeDiskUsage: (rootPath: string) =>
    invoke<DiskAnalysisResult>('analyze_disk_usage', { rootPath }),
  revealInExplorer: (path: string) =>
    invoke<void>('reveal_in_explorer', { path }),

  showMainWindow: () => invoke<void>('show_main_window'),
  toggleMainWindow: () => invoke<void>('toggle_main_window'),
  toggleOverlayWindow: () => invoke<void>('toggle_overlay_window'),
  hideOverlayWindow: () => invoke<void>('hide_overlay_window'),
  toggleHudWindow: () => invoke<void>('toggle_hud_window'),
  getOverlayVisible: () => invoke<boolean>('get_overlay_visible'),
  getHudVisible: () => invoke<boolean>('get_hud_visible'),

  openExternal: async (url: string) => {
    if (isTauriEnv()) {
      await openUrl(url);
    } else {
      window.open(url, '_blank');
    }
  },

  windowControls: {
    minimize: () => getCurrentWindow().minimize(),
    toggleMaximize: () => getCurrentWindow().toggleMaximize(),
    close: () => getCurrentWindow().close(),
    startDragging: () => getCurrentWindow().startDragging(),
  },

  onTelemetry: (cb: (snap: TelemetrySnapshot) => void): Promise<UnlistenFn> =>
    listen<TelemetrySnapshot>('telemetry-tick', (e) => cb(e.payload)),

  onAppProgress: (cb: (prog: AppActionProgress) => void): Promise<UnlistenFn> =>
    listen<AppActionProgress>('app-action-progress', (e) => cb(e.payload)),

  onSelfUpdateProgress: (
    cb: (prog: SelfUpdateProgress) => void,
  ): Promise<UnlistenFn> =>
    listen<SelfUpdateProgress>('self-update-progress', (e) => cb(e.payload)),

  onOverlayOpened: (cb: () => void): Promise<UnlistenFn> =>
    listen<void>('overlay-opened', () => cb()),

  onSettingsUpdated: (cb: (s: AppSettings) => void): Promise<UnlistenFn> =>
    listen<AppSettings>('settings-updated', (e) => cb(e.payload)),

  onGameModeChanged: (cb: (s: GameModeStatus) => void): Promise<UnlistenFn> =>
    listen<GameModeStatus>('game-mode-changed', (e) => cb(e.payload)),

  onShutdownTimerTick: (
    cb: (s: ShutdownTimerState) => void,
  ): Promise<UnlistenFn> =>
    listen<ShutdownTimerState>('shutdown-timer-tick', (e) => cb(e.payload)),

  onHudVisibilityChanged: (cb: (visible: boolean) => void): Promise<UnlistenFn> =>
    listen<boolean>('hud-visibility-changed', (e) => cb(e.payload)),

  onPlaytimeUpdated: (
    cb: (map: Record<string, number>) => void,
  ): Promise<UnlistenFn> =>
    listen<Record<string, number>>('playtime-updated', (e) => cb(e.payload)),
};

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 МБ';
  const units = ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val >= 10 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

export function formatSpeed(kbps: number): string {
  if (kbps >= 1024) {
    return `${(kbps / 1024).toFixed(1)} МБ/с`;
  }
  return `${Math.round(kbps)} КБ/с`;
}

export function formatHotkeyDisplay(combo: string): string {
  return combo
    .replace('CommandOrControl', 'Ctrl')
    .replace(/\+/g, ' + ');
}
