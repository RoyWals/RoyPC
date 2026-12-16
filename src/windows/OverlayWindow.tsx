import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Cpu,
  Flame,
  LayoutDashboard,
  MemoryStick,
  Monitor,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import {
  api,
  AppSettings,
  AudioOverview,
  formatHotkeyDisplay,
  GameItem,
  GameModeStatus,
  TelemetrySnapshot,
} from '../lib/api';

export function OverlayWindow() {
  const [telemetry, setTelemetry] = useState<TelemetrySnapshot | null>(null);
  const [audio, setAudio] = useState<AudioOverview | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [gameMode, setGameMode] = useState<GameModeStatus>({
    active: false,
    closedApps: [],
  });
  const [hudActive, setHudActive] = useState(false);
  const [favGames, setFavGames] = useState<GameItem[]>([]);
  const [timeStr, setTimeStr] = useState('');
  const [animKey, setAnimKey] = useState(0);

  const refreshControls = useCallback(async () => {
    try {
      const [aud, cfg, gm, hud, lib] = await Promise.all([
        api.getAudioSessions(),
        api.getSettings(),
        api.getGameModeState(),
        api.getHudVisible(),
        api.scanGameLibrary().catch(() => null),
      ]);
      setAudio(aud);
      setSettings(cfg);
      setGameMode(gm);
      setHudActive(hud);
      if (lib) {
        const favs = lib.games
          .filter((g) => g.installed && lib.userData.favorites.includes(g.id))
          .slice(0, 3);
        setFavGames(favs);
      }
    } catch {
      // ignore transient errors
    }
  }, []);

  useEffect(() => {
    refreshControls();

    const updateClock = () => {
      const now = new Date();
      setTimeStr(
        now.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }),
      );
    };
    updateClock();
    const clockTimer = setInterval(updateClock, 10000);

    const unlistenTel = api.onTelemetry(setTelemetry);
    const unlistenCfg = api.onSettingsUpdated(setSettings);
    const unlistenGm = api.onGameModeChanged(setGameMode);
    const unlistenOpen = api.onOverlayOpened(() => {
      setAnimKey((k) => k + 1);
      refreshControls();
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        api.hideOverlayWindow();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      clearInterval(clockTimer);
      window.removeEventListener('keydown', onKeyDown);
      unlistenTel.then((u) => u());
      unlistenCfg.then((u) => u());
      unlistenGm.then((u) => u());
      unlistenOpen.then((u) => u());
    };
  }, [refreshControls]);

  const sideClass =
    settings?.overlaySide === 'right'
      ? 'animate-slide-right border-l'
      : 'animate-slide-left border-r';

  return (
    <div className="h-screen w-screen bg-transparent p-2">
      <div
        key={animKey}
        className={`${sideClass} flex h-full w-full flex-col justify-between rounded-2xl border border-violet-500/35 bg-[#0A0911]/94 p-4 text-zinc-100 shadow-2xl shadow-black/80 backdrop-blur-xl`}
      >
        {/* Top bar */}
        <div>
          <div className="flex items-center justify-between border-b border-white/10 pb-3">
            <div className="flex items-center gap-2.5">
              <img
                src="/assets/aistudio/RoyWalss_65458616.jpg"
                alt="RoyPC"
                className="h-7 w-7 rounded-lg border border-white/15 object-cover"
              />
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-display text-sm font-semibold tracking-wider text-white">
                    ROYPC
                  </span>
                  <span className="text-[11px] font-medium text-violet-300">
                    {timeStr}
                  </span>
                </div>
                <div className="text-[10px] text-zinc-500">
                  {settings
                    ? formatHotkeyDisplay(settings.hotkeyOverlay)
                    : 'Ctrl + Alt + O'}{' '}
                  чтобы скрыть
                </div>
              </div>
            </div>

            <button
              onClick={() => api.hideOverlayWindow()}
              className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-white/10 hover:text-white"
              title="Скрыть (Esc)"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Live compact stats */}
          <div className="mt-3 grid grid-cols-3 gap-2">
            <div className="rounded-xl border border-white/8 bg-white/[0.03] p-2.5">
              <div className="flex items-center gap-1 text-[10px] text-zinc-400">
                <Cpu className="h-3 w-3 text-violet-400" /> CPU
              </div>
              <div className="mt-0.5 text-sm font-bold text-white">
                {telemetry ? `${telemetry.cpuPercent.toFixed(0)}%` : '—'}
              </div>
              {telemetry?.cpuTempC !== undefined && (
                <div className="text-[10px] text-amber-300">
                  {telemetry.cpuTempC}°C
                </div>
              )}
            </div>

            <div className="rounded-xl border border-white/8 bg-white/[0.03] p-2.5">
              <div className="flex items-center gap-1 text-[10px] text-zinc-400">
                <Activity className="h-3 w-3 text-rose-400" /> GPU
              </div>
              <div className="mt-0.5 text-sm font-bold text-white">
                {telemetry?.gpuPercent !== undefined
                  ? `${telemetry.gpuPercent.toFixed(0)}%`
                  : '—'}
              </div>
              {telemetry?.gpuTempC !== undefined && (
                <div className="text-[10px] text-amber-300">
                  {telemetry.gpuTempC}°C
                </div>
              )}
            </div>

            <div className="rounded-xl border border-white/8 bg-white/[0.03] p-2.5">
              <div className="flex items-center gap-1 text-[10px] text-zinc-400">
                <MemoryStick className="h-3 w-3 text-indigo-400" /> ОЗУ
              </div>
              <div className="mt-0.5 text-sm font-bold text-white">
                {telemetry ? `${telemetry.ramUsedGb.toFixed(1)} ГБ` : '—'}
              </div>
              <div className="text-[10px] text-zinc-500">
                {telemetry ? `${telemetry.ramPercent.toFixed(0)}%` : ''}
              </div>
            </div>
          </div>

          {/* Media controls */}
          <div className="mt-3 flex items-center justify-between rounded-xl border border-white/8 bg-white/[0.03] px-3 py-2">
            <span className="text-xs font-medium text-zinc-300">
              Управление музыкой
            </span>
            <div className="flex items-center gap-1">
              <button
                onClick={() => api.mediaControl('prev')}
                className="rounded-lg p-1.5 text-zinc-300 hover:bg-white/10 hover:text-white"
                title="Предыдущий трек"
              >
                <SkipBack className="h-3.5 w-3.5" />
              </button>
              <button
                onClick={() => api.mediaControl('play_pause')}
                className="rounded-lg bg-violet-600/30 p-1.5 text-violet-200 hover:bg-violet-600/50"
                title="Пауза / Воспроизведение"
              >
                <Pause className="h-3.5 w-3.5" />
              </button>
              <button
                onClick={() => api.mediaControl('next')}
                className="rounded-lg p-1.5 text-zinc-300 hover:bg-white/10 hover:text-white"
                title="Следующий трек"
              >
                <SkipForward className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Volume mixer */}
          <div className="mt-3 rounded-xl border border-white/8 bg-white/[0.03] p-3">
            <div className="mb-2 text-xs font-semibold text-white">
              Микшер громкости
            </div>

            {audio && (
              <div className="space-y-2.5 max-h-44 overflow-y-auto pr-1">
                {/* Master */}
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      const nextMuted = !audio.masterMuted;
                      setAudio({ ...audio, masterMuted: nextMuted });
                      api.setMasterVolume(audio.masterVolume, nextMuted);
                    }}
                    className="text-violet-300 hover:text-white"
                  >
                    {audio.masterMuted ? (
                      <VolumeX className="h-3.5 w-3.5 text-rose-400" />
                    ) : (
                      <Volume2 className="h-3.5 w-3.5" />
                    )}
                  </button>
                  <span className="w-20 truncate text-[11px] font-semibold text-white">
                    Общий звук
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={audio.masterVolume}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setAudio({ ...audio, masterVolume: val });
                      api.setMasterVolume(val, audio.masterMuted);
                    }}
                    className="roy-slider flex-1"
                  />
                  <span className="w-7 text-right text-[10px] text-zinc-400">
                    {audio.masterVolume}%
                  </span>
                </div>

                {/* App sessions */}
                {audio.sessions.map((s) => (
                  <div key={s.pid} className="flex items-center gap-2">
                    <button
                      onClick={() => {
                        const nextMuted = !s.muted;
                        setAudio({
                          ...audio,
                          sessions: audio.sessions.map((x) =>
                            x.pid === s.pid ? { ...x, muted: nextMuted } : x,
                          ),
                        });
                        api.setAppVolume(s.pid, s.volume, nextMuted);
                      }}
                      className="text-zinc-400 hover:text-white"
                    >
                      {s.muted ? (
                        <VolumeX className="h-3.5 w-3.5 text-rose-400" />
                      ) : (
                        <Volume2 className="h-3.5 w-3.5" />
                      )}
                    </button>
                    <span className="w-20 truncate text-[11px] text-zinc-300">
                      {s.name}
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={s.volume}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setAudio({
                          ...audio,
                          sessions: audio.sessions.map((x) =>
                            x.pid === s.pid ? { ...x, volume: val } : x,
                          ),
                        });
                        api.setAppVolume(s.pid, val, s.muted);
                      }}
                      className="roy-slider flex-1"
                    />
                    <span className="w-7 text-right text-[10px] text-zinc-500">
                      {s.volume}%
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Quick Launch Favorite Games */}
          {favGames.length > 0 && (
            <div className="mt-3 rounded-xl border border-white/8 bg-white/[0.03] p-2.5">
              <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                Быстрый запуск
              </div>
              <div className="flex flex-wrap gap-1.5">
                {favGames.map((g) => (
                  <button
                    key={g.id}
                    onClick={() => api.launchGame(g.launchTarget)}
                    className="flex items-center gap-1 rounded-lg bg-emerald-600/20 border border-emerald-500/30 px-2 py-1 text-[11px] font-medium text-emerald-200 hover:bg-emerald-600/35"
                  >
                    <Play className="h-2.5 w-2.5 fill-emerald-300" />
                    <span className="max-w-[95px] truncate">{g.name}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Mini Task Manager */}
          <div className="mt-3 rounded-xl border border-white/8 bg-white/[0.03] p-3">
            <div className="mb-2 text-xs font-semibold text-white">
              Топ процессов
            </div>
            <div className="space-y-1.5">
              {(telemetry?.topProcesses ?? []).slice(0, 5).map((p) => (
                <div
                  key={p.pid}
                  className="flex items-center justify-between text-[11px]"
                >
                  <span className="w-32 truncate text-zinc-200">{p.name}</span>
                  <span className="text-zinc-400">
                    {p.cpuPercent.toFixed(0)}% · {p.memoryMb.toFixed(0)} МБ
                  </span>
                  <button
                    onClick={() => api.killProcess(p.pid)}
                    className="rounded p-1 text-rose-400 hover:bg-rose-500/20"
                    title="Завершить процесс"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Bottom quick actions */}
        <div className="mt-3 grid grid-cols-2 gap-2 pt-2 border-t border-white/10">
          <button
            onClick={async () => {
              const next = await api.setGameMode(!gameMode.active);
              setGameMode(next);
            }}
            className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold transition ${
              gameMode.active
                ? 'bg-rose-600 text-white'
                : 'border border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10'
            }`}
          >
            <Flame className="h-3.5 w-3.5" />
            {gameMode.active ? 'Игровой: ВКЛ' : 'Игровой режим'}
          </button>

          <button
            onClick={async () => {
              await api.toggleHudWindow();
              setHudActive((h) => !h);
            }}
            className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold transition ${
              hudActive
                ? 'bg-violet-600 text-white'
                : 'border border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10'
            }`}
          >
            <Monitor className="h-3.5 w-3.5" />
            Mini-HUD
          </button>

          <button
            onClick={() => api.flushNetwork()}
            className="flex items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-white/5 py-2 text-xs font-medium text-zinc-200 hover:bg-white/10"
          >
            <Zap className="h-3.5 w-3.5 text-amber-400" />
            Освежить сеть
          </button>

          <button
            onClick={() => {
              api.hideOverlayWindow();
              api.toggleMainWindow();
            }}
            className="flex items-center justify-center gap-1.5 rounded-xl border border-violet-500/35 bg-violet-600/20 py-2 text-xs font-semibold text-violet-100 hover:bg-violet-600/35"
          >
            <LayoutDashboard className="h-3.5 w-3.5" />
            Открыть RoyPC
          </button>
        </div>
      </div>
    </div>
  );
}
