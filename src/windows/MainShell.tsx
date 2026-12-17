import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Download,
  Flame,
  Gamepad2,
  LayoutGrid,
  Minus,
  PanelLeft,
  Settings,
  Sparkles,
  Square,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { IntroSplash } from '../components/IntroSplash';
import {
  api,
  AppActionProgress,
  AppSettings,
  AppStatusInfo,
  AppUpdateInfo,
  CatalogApp,
  formatHotkeyDisplay,
  GameLibraryResponse,
  LibraryUserData,
  SelfUpdateProgress,
  TelemetrySnapshot,
} from '../lib/api';
import { AppsPage } from '../pages/AppsPage';
import { CleanerPage } from '../pages/CleanerPage';
import { GamesPage } from '../pages/GamesPage';
import { MonitorPage } from '../pages/MonitorPage';
import { SettingsPage } from '../pages/SettingsPage';
import { ToolsPage } from '../pages/ToolsPage';

type NavTab = 'games' | 'apps' | 'monitor' | 'cleaner' | 'tools' | 'settings';

export interface AppQueueJob {
  appId: string;
  type: 'install' | 'update' | 'uninstall';
}

const NAV_ITEMS: { id: NavTab; label: string; icon: typeof LayoutGrid }[] = [
  { id: 'games', label: 'Мои игры', icon: Gamepad2 },
  { id: 'apps', label: 'Приложения', icon: LayoutGrid },
  { id: 'monitor', label: 'Мониторинг', icon: Activity },
  { id: 'cleaner', label: 'Очистка ПК', icon: Trash2 },
  { id: 'tools', label: 'Утилиты', icon: Wrench },
  { id: 'settings', label: 'Настройки', icon: Settings },
];

export function MainShell() {
  const [tab, setTab] = useState<NavTab>('games');
  const [appVersion, setAppVersion] = useState('1.3.1');
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [dismissedGpuAlert, setDismissedGpuAlert] = useState(false);
  const [dismissedDiskAlert, setDismissedDiskAlert] = useState(false);
  const [showIntro, setShowIntro] = useState(false);
  const [telemetry, setTelemetry] = useState<TelemetrySnapshot | null>(null);
  const [updateInfo, setUpdateInfo] = useState<AppUpdateInfo | null>(null);
  const [selfUpdating, setSelfUpdating] = useState<SelfUpdateProgress | null>(
    null,
  );
  const [updateErr, setUpdateErr] = useState<string | null>(null);

  // Lifted App Hub state (persists across tab switches + sequential queue)
  const [catalogApps, setCatalogApps] = useState<CatalogApp[]>([]);
  const [appStatuses, setAppStatuses] = useState<Record<string, AppStatusInfo>>(
    {},
  );
  const [scanningApps, setScanningApps] = useState(true);
  const [progressMap, setProgressMap] = useState<
    Record<string, AppActionProgress>
  >({});
  const [appQueue, setAppQueue] = useState<AppQueueJob[]>([]);
  const [activeJob, setActiveJob] = useState<AppQueueJob | null>(null);
  const needsAppRescanRef = useRef(false);
  const [gameModeToast, setGameModeToast] = useState<{
    active: boolean;
    text: string;
  } | null>(null);

  // Lifted Game Library state
  const [library, setLibrary] = useState<GameLibraryResponse | null>(null);
  const [scanningLibrary, setScanningLibrary] = useState(true);

  const refreshLibrary = useCallback(async () => {
    setScanningLibrary(true);
    try {
      const lib = await api.scanGameLibrary();
      setLibrary(lib);
    } catch {
      // keep previous library
    } finally {
      setScanningLibrary(false);
    }
  }, []);

  const handleSaveLibraryUserData = useCallback(
    async (data: LibraryUserData) => {
      const saved = await api.saveLibraryUserData(data);
      setLibrary((prev) => (prev ? { ...prev, userData: saved } : prev));
    },
    [],
  );

  const refreshApps = useCallback(async () => {
    setScanningApps(true);
    try {
      const [cat, statList] = await Promise.all([
        api.getCatalog(),
        api.scanInstalledAndUpdates(),
      ]);
      setCatalogApps(cat.apps);
      const map: Record<string, AppStatusInfo> = {};
      for (const s of statList) {
        map[s.id] = s;
      }
      setAppStatuses(map);
    } catch {
      // keep previous state if scan fails
    } finally {
      setScanningApps(false);
    }
  }, []);

  const checkUpdates = useCallback(async () => {
    try {
      const info = await api.checkAppUpdate();
      setUpdateInfo(info);
    } catch {
      // ignore offline
    }
  }, []);

  useEffect(() => {
    api.getAppVersion().then(setAppVersion).catch(() => {});

    Promise.all([api.getSettings(), api.wasStartedMinimized()])
      .then(([cfg, silentBoot]) => {
        setSettings(cfg);
        if (cfg.showIntroOnStart && !silentBoot) {
          setShowIntro(true);
        }
      })
      .catch(() => {});

    refreshApps();
    refreshLibrary();
    checkUpdates();

    const unlistenTel = api.onTelemetry(setTelemetry);
    const unlistenUpd = api.onSelfUpdateProgress(setSelfUpdating);
    const unlistenProg = api.onAppProgress((prog) => {
      setProgressMap((prev) => ({ ...prev, [prog.appId]: prog }));
      if (prog.stage === 'done') {
        needsAppRescanRef.current = true;
      }
    });
    const unlistenGm = api.onGameModeChanged((gm) => {
      const text =
        gm.summary ||
        (gm.active
          ? 'Игровой режим включён.'
          : 'Обычный режим питания восстановлен.');
      setGameModeToast({ active: gm.active, text });
    });
    const unlistenPlaytime = api.onPlaytimeUpdated((secsMap) => {
      setLibrary((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          userData: {
            ...prev.userData,
            localPlaytimeSeconds: secsMap,
          },
          games: prev.games.map((g) => {
            if (g.platform === 'steam' && g.playtimeHours != null) return g;
            const secs = secsMap[g.id];
            if (secs != null && secs >= 180) {
              return {
                ...g,
                playtimeHours: Math.max(0.1, Math.round((secs / 3600) * 10) / 10),
              };
            }
            return g;
          }),
        };
      });
    });

    const updateTimer = window.setInterval(() => {
      checkUpdates();
    }, 30 * 60 * 1000);

    return () => {
      window.clearInterval(updateTimer);
      unlistenTel.then((u) => u());
      unlistenUpd.then((u) => u());
      unlistenProg.then((u) => u());
      unlistenGm.then((u) => u());
      unlistenPlaytime.then((u) => u());
    };
  }, [checkUpdates, refreshApps, refreshLibrary]);

  useEffect(() => {
    if (!gameModeToast) return;
    const t = window.setTimeout(() => setGameModeToast(null), 5000);
    return () => window.clearTimeout(t);
  }, [gameModeToast]);

  // Auto-reset dismissed health alerts once metrics return to safe levels
  useEffect(() => {
    if (!settings || !telemetry) return;
    if (
      dismissedGpuAlert &&
      telemetry.gpuTempC != null &&
      telemetry.gpuTempC <= settings.alertGpuTempC - 8
    ) {
      setDismissedGpuAlert(false);
    }
    const sysDisk = telemetry.disks.find((d) =>
      d.mountPoint.toUpperCase().startsWith('C:'),
    );
    if (
      dismissedDiskAlert &&
      sysDisk &&
      sysDisk.freeGb >= settings.alertLowDiskGb + 3
    ) {
      setDismissedDiskAlert(false);
    }
  }, [telemetry, settings, dismissedGpuAlert, dismissedDiskAlert]);

  // Rescan installed apps only after queue finishes so winget list never collides with winget install
  useEffect(() => {
    if (activeJob || appQueue.length > 0 || !needsAppRescanRef.current) return;
    needsAppRescanRef.current = false;
    const timer = window.setTimeout(() => {
      api
        .scanInstalledAndUpdates()
        .then((list) => {
          const map: Record<string, AppStatusInfo> = {};
          for (const s of list) map[s.id] = s;
          setAppStatuses(map);
        })
        .catch(() => {});
    }, 700);
    return () => window.clearTimeout(timer);
  }, [activeJob, appQueue.length]);

  // Sequential App Hub queue runner (prevents parallel Windows Installer conflicts)
  useEffect(() => {
    if (activeJob || appQueue.length === 0) return;

    const [nextJob, ...rest] = appQueue;
    setActiveJob(nextJob);
    setAppQueue(rest);

    const initialMsg =
      nextJob.type === 'update'
        ? 'Обновление программы...'
        : nextJob.type === 'uninstall'
          ? 'Удаление программы...'
          : 'Подготовка установки...';

    setProgressMap((prev) => ({
      ...prev,
      [nextJob.appId]: {
        appId: nextJob.appId,
        stage: 'working',
        percent: 12,
        message: initialMsg,
        vpnHint: false,
      },
    }));

    const run = async () => {
      try {
        if (nextJob.type === 'install') {
          await api.installApp(nextJob.appId);
        } else if (nextJob.type === 'update') {
          await api.updateApp(nextJob.appId);
        } else {
          await api.uninstallApp(nextJob.appId);
        }
      } catch {
        // handled via app-action-progress event
      } finally {
        setActiveJob(null);
      }
    };

    run();
  }, [activeJob, appQueue]);

  const enqueueAppJob = useCallback(
    (appId: string, type: 'install' | 'update' | 'uninstall') => {
      if (activeJob?.appId === appId) return;
      setAppQueue((prev) => {
        if (prev.some((j) => j.appId === appId)) return prev;
        return [...prev, { appId, type }];
      });
    },
    [activeJob],
  );

  const enqueueUpdateAll = useCallback(() => {
    const ids = Object.values(appStatuses)
      .filter((s) => s.hasUpdate)
      .map((s) => s.id);
    if (ids.length === 0) return;
    setAppQueue((prev) => {
      const existing = new Set(prev.map((j) => j.appId));
      if (activeJob) existing.add(activeJob.appId);
      const additions: AppQueueJob[] = ids
        .filter((id) => !existing.has(id))
        .map((appId) => ({ appId, type: 'update' }));
      return [...prev, ...additions];
    });
  }, [appStatuses, activeJob]);

  const cancelQueuedJob = useCallback((appId: string) => {
    setAppQueue((prev) => prev.filter((j) => j.appId !== appId));
  }, []);

  const appUpdatesCount = useMemo(
    () => Object.values(appStatuses).filter((s) => s.hasUpdate).length,
    [appStatuses],
  );

  const handleSaveSettings = useCallback(async (next: AppSettings) => {
    const saved = await api.saveSettings(next);
    setSettings(saved);
  }, []);

  const handleInstallUpdate = useCallback(async () => {
    if (selfUpdating) return;
    setUpdateErr(null);
    setSelfUpdating({
      stage: 'checking',
      percent: 10,
      message: 'Подключение к GitHub...',
    });
    try {
      await api.installAppUpdate();
    } catch (e) {
      setSelfUpdating(null);
      setUpdateErr(String(e));
    }
  }, []);

  const gpuOverheat =
    (settings?.healthAlertsEnabled ?? true) &&
    !dismissedGpuAlert &&
    telemetry?.gpuTempC != null &&
    telemetry.gpuTempC >= (settings?.alertGpuTempC ?? 85);

  const systemDisk = telemetry?.disks.find((d) =>
    d.mountPoint.toUpperCase().startsWith('C:'),
  );
  const lowDiskSpace =
    (settings?.healthAlertsEnabled ?? true) &&
    !dismissedDiskAlert &&
    systemDisk != null &&
    systemDisk.freeGb <= (settings?.alertLowDiskGb ?? 15);

  return (
    <div className="relative flex h-screen w-screen flex-col overflow-hidden bg-[#060608] text-zinc-100">
      {/* Custom Frameless Titlebar */}
      <header
        onMouseDown={(e) => {
          if (e.button !== 0) return;
          if ((e.target as HTMLElement).closest('button')) return;
          api.windowControls.startDragging();
        }}
        className="flex h-11 shrink-0 items-center justify-between border-b border-white/8 bg-[#09080F] px-3.5"
      >
        <div className="flex items-center gap-2.5">
          <img
            src="/assets/aistudio/RoyWalss_65458616.jpg"
            alt="RoyWals"
            className="h-6 w-6 rounded-md border border-white/15 object-cover"
          />
          <span className="font-display text-sm font-semibold tracking-wider text-white">
            ROYPC
          </span>
          <span className="rounded-md bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-medium text-violet-300">
            v{appVersion}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {updateInfo?.hasUpdate && (
            <button
              onClick={handleInstallUpdate}
              className="animate-update-glow flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-violet-600 to-rose-600 px-3 py-1 text-[11px] font-semibold text-white transition hover:brightness-110"
            >
              <Sparkles className="h-3 w-3" />
              Вышла v{updateInfo.latestVersion} — Обновить
            </button>
          )}

          <button
            onClick={() => api.toggleOverlayWindow()}
            className="hidden sm:flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[11px] text-zinc-300 transition hover:border-violet-500/40 hover:text-white"
            title="Открыть боковую шторку поверх игр"
          >
            <PanelLeft className="h-3 w-3 text-violet-400" />
            Шторка (
            {settings
              ? formatHotkeyDisplay(settings.hotkeyOverlay)
              : 'Ctrl + Alt + O'}
            )
          </button>

          <div className="ml-1 flex items-center gap-1">
            <button
              onClick={() => api.windowControls.minimize()}
              className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-white/10 hover:text-white"
              title="Свернуть"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={() => api.windowControls.toggleMaximize()}
              className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-white/10 hover:text-white"
              title="Развернуть"
            >
              <Square className="h-3 w-3" />
            </button>
            <button
              onClick={() => api.windowControls.close()}
              className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-rose-600/80 hover:text-white"
              title={
                settings?.minimizeToTray ? 'Свернуть в трей' : 'Закрыть'
              }
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Body */}
      <div className="flex min-h-0 flex-1">
        {/* Sidebar */}
        <aside className="flex w-52 shrink-0 flex-col justify-between border-r border-white/8 bg-[#09080E] p-3">
          <nav className="space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;

              return (
                <button
                  key={item.id}
                  onClick={() => setTab(item.id)}
                  className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-xs font-semibold transition ${
                    active
                      ? 'border border-violet-500/35 bg-gradient-to-r from-violet-600/25 to-rose-600/10 text-white shadow-sm'
                      : 'border border-transparent text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200'
                  }`}
                >
                  <span className="flex items-center gap-3">
                    <Icon
                      className={`h-4 w-4 ${
                        active ? 'text-violet-400' : 'text-zinc-500'
                      }`}
                    />
                    <span>{item.label}</span>
                  </span>

                  {item.id === 'apps' && appUpdatesCount > 0 && (
                    <span className="rounded-full bg-rose-500 px-1.5 py-0.5 text-[10px] font-bold text-white shadow-sm shadow-rose-950">
                      {appUpdatesCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Bottom live mini-summary & update card */}
          <div className="space-y-2.5">
            {updateInfo?.hasUpdate && (
              <div className="animate-update-glow rounded-xl border border-rose-500/40 bg-gradient-to-br from-violet-950/60 to-rose-950/40 p-3">
                <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                  <Download className="h-3.5 w-3.5 text-rose-400" />
                  Обновление v{updateInfo.latestVersion}
                </div>
                <p className="mt-1 text-[11px] text-zinc-300">
                  Новая версия уже на GitHub.
                </p>
                <button
                  onClick={handleInstallUpdate}
                  className="mt-2 w-full rounded-lg bg-gradient-to-r from-violet-600 to-rose-600 py-1.5 text-[11px] font-semibold text-white hover:brightness-110"
                >
                  Обновить в 1 клик
                </button>
              </div>
            )}

            <div className="rounded-xl border border-white/6 bg-black/35 p-3 text-[11px]">
              <div className="flex items-center justify-between text-zinc-400">
                <span>CPU</span>
                <span className="font-semibold text-white">
                  {telemetry ? `${telemetry.cpuPercent.toFixed(0)}%` : '—'}
                </span>
              </div>
              <div className="mt-1 flex items-center justify-between text-zinc-400">
                <span>GPU</span>
                <span className="font-semibold text-white">
                  {telemetry?.gpuPercent != null
                    ? `${telemetry.gpuPercent.toFixed(0)}%`
                    : '—'}
                </span>
              </div>
              <div className="mt-1 flex items-center justify-between text-zinc-400">
                <span>ОЗУ</span>
                <span className="font-semibold text-white">
                  {telemetry ? `${telemetry.ramUsedGb.toFixed(1)} ГБ` : '—'}
                </span>
              </div>
            </div>
          </div>
        </aside>

        {/* Active Page */}
        <main className="flex min-w-0 flex-1 flex-col bg-gradient-to-br from-[#07060B] via-[#060608] to-[#0C0914] p-6">
          {(gpuOverheat || lowDiskSpace) && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-500/35 bg-amber-950/30 px-4 py-2.5 text-xs text-amber-100">
              <div className="flex flex-wrap items-center gap-3">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
                {gpuOverheat && (
                  <span>
                    Видеокарта нагрелась до{' '}
                    <b>{telemetry?.gpuTempC}°C</b> — проверьте охлаждение.
                  </span>
                )}
                {lowDiskSpace && (
                  <span>
                    На диске C: осталось мало места (
                    <b>{systemDisk?.freeGb} ГБ</b>).
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                {lowDiskSpace && (
                  <button
                    onClick={() => setTab('cleaner')}
                    className="rounded-lg bg-amber-500/25 px-3 py-1 text-[11px] font-semibold text-amber-100 hover:bg-amber-500/40"
                  >
                    Открыть очистку
                  </button>
                )}
                <button
                  onClick={() => {
                    if (gpuOverheat) setDismissedGpuAlert(true);
                    if (lowDiskSpace) setDismissedDiskAlert(true);
                  }}
                  className="rounded-lg p-1 text-amber-300 hover:bg-white/10"
                  title="Скрыть"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          <div className="min-h-0 flex-1">
          {tab === 'games' && (
            <GamesPage
              library={library}
              scanning={scanningLibrary}
              onRefresh={refreshLibrary}
              onSaveUserData={handleSaveLibraryUserData}
            />
          )}
          {tab === 'apps' && (
            <AppsPage
              apps={catalogApps}
              statuses={appStatuses}
              scanning={scanningApps}
              progressMap={progressMap}
              queue={appQueue}
              activeJob={activeJob}
              onRefresh={refreshApps}
              onEnqueue={enqueueAppJob}
              onUpdateAll={enqueueUpdateAll}
              onCancelQueued={cancelQueuedJob}
            />
          )}
          {tab === 'monitor' && <MonitorPage telemetry={telemetry} />}
          {(tab === 'cleaner' || tab === 'tools' || tab === 'settings') &&
            !settings && (
              <div className="flex h-full items-center justify-center text-xs text-zinc-400">
                Загрузка параметров...
              </div>
            )}
          {tab === 'cleaner' && settings && (
            <CleanerPage
              settings={settings}
              disks={telemetry?.disks ?? []}
              onSaveSettings={handleSaveSettings}
            />
          )}
          {tab === 'tools' && settings && (
            <ToolsPage
              settings={settings}
              onSaveSettings={handleSaveSettings}
            />
          )}
          {tab === 'settings' && settings && (
            <SettingsPage
              appVersion={appVersion}
              settings={settings}
              onSaveSettings={handleSaveSettings}
              onReplayIntro={() => setShowIntro(true)}
              updateInfo={updateInfo}
              onCheckUpdate={checkUpdates}
              onInstallUpdate={handleInstallUpdate}
            />
          )}
          </div>
        </main>
      </div>

      {/* Self-Update Progress Modal */}
      {(selfUpdating || updateErr) && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-2xl border border-violet-500/35 bg-[#0D0C14] p-5 shadow-2xl">
            <h3 className="text-sm font-bold text-white">
              Обновление RoyPC
            </h3>
            {updateErr ? (
              <>
                <p className="mt-2 text-xs text-rose-300">{updateErr}</p>
                <div className="mt-4 flex justify-end gap-2">
                  {updateInfo?.releaseUrl && (
                    <button
                      onClick={() => api.openExternal(updateInfo.releaseUrl)}
                      className="rounded-xl bg-violet-600 px-3.5 py-2 text-xs font-semibold text-white"
                    >
                      Открыть на GitHub
                    </button>
                  )}
                  <button
                    onClick={() => setUpdateErr(null)}
                    className="rounded-xl border border-white/10 px-3.5 py-2 text-xs text-zinc-300"
                  >
                    Закрыть
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="mt-2 text-xs text-zinc-300">
                  {selfUpdating?.message}
                </p>
                <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-violet-500 to-rose-500 transition-all"
                    style={{ width: `${selfUpdating?.percent ?? 40}%` }}
                  />
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Game Mode Summary Toast */}
      {gameModeToast && (
        <div className="fixed bottom-5 right-5 z-30 flex max-w-sm items-center gap-2.5 rounded-2xl border border-violet-500/40 bg-[#120F1C]/95 px-4 py-3 text-xs text-zinc-100 shadow-2xl backdrop-blur-md">
          <Flame
            className={`h-4 w-4 shrink-0 ${
              gameModeToast.active ? 'text-rose-400' : 'text-emerald-400'
            }`}
          />
          <span className="leading-snug">{gameModeToast.text}</span>
          <button
            onClick={() => setGameModeToast(null)}
            className="ml-1 rounded p-0.5 text-zinc-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* 3D Intro Splash (auto-unmounts on finish, freeing 100% GPU) */}
      {showIntro && (
        <IntroSplash
          soundEnabled={settings?.introSoundEnabled ?? true}
          onFinish={() => setShowIntro(false)}
        />
      )}
    </div>
  );
}
