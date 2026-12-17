import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Check,
  Copy,
  Cpu,
  Flame,
  LayoutDashboard,
  Maximize2,
  MemoryStick,
  Monitor,
  Pause,
  Play,
  Plus,
  SkipBack,
  SkipForward,
  StickyNote,
  Timer,
  Trash2,
  Volume2,
  VolumeX,
  X,
  XCircle,
} from 'lucide-react';
import {
  api,
  AppSettings,
  AudioOverview,
  formatHotkeyDisplay,
  GameItem,
  GameModeStatus,
  GamingNote,
  ShutdownTimerState,
  TelemetrySnapshot,
} from '../lib/api';

function formatCountdown(secs: number): string {
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function OverlayWindow() {
  const [overlayTab, setOverlayTab] = useState<'panel' | 'notes'>('panel');
  const [telemetry, setTelemetry] = useState<TelemetrySnapshot | null>(null);
  const [audio, setAudio] = useState<AudioOverview | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [gameMode, setGameMode] = useState<GameModeStatus>({
    active: false,
    closedApps: [],
  });
  const [hudActive, setHudActive] = useState(false);
  const [favGames, setFavGames] = useState<GameItem[]>([]);
  const [shutdownTimer, setShutdownTimer] = useState<ShutdownTimerState | null>(
    null,
  );
  const [notes, setNotes] = useState<GamingNote[]>([]);
  const [activeNoteId, setActiveNoteId] = useState<string>('note-default');
  const [noteSavedHint, setNoteSavedHint] = useState(false);
  const [noteCopied, setNoteCopied] = useState(false);
  const [togglingGm, setTogglingGm] = useState(false);
  const [overlayNotice, setOverlayNotice] = useState<string | null>(null);
  const [timeStr, setTimeStr] = useState('');
  const [animKey, setAnimKey] = useState(0);
  const saveTimeoutRef = useRef<number | null>(null);
  const pendingNotesRef = useRef<GamingNote[] | null>(null);
  const masterVolTimerRef = useRef<number | null>(null);
  const appVolTimerRef = useRef<Record<number, number>>({});

  const flushNotes = useCallback(() => {
    if (saveTimeoutRef.current) {
      window.clearTimeout(saveTimeoutRef.current);
      saveTimeoutRef.current = null;
    }
    const pending = pendingNotesRef.current;
    if (pending) {
      pendingNotesRef.current = null;
      api
        .saveGamingNotes(pending)
        .then(() => {
          setNoteSavedHint(true);
          window.setTimeout(() => setNoteSavedHint(false), 1200);
        })
        .catch(() => {});
    }
  }, []);

  const refreshControls = useCallback(async () => {
    try {
      const [aud, cfg, gm, hud, favs, timer, loadedNotes] = await Promise.all([
        api.getAudioSessions(),
        api.getSettings(),
        api.getGameModeState(),
        api.getHudVisible(),
        api.getFavoriteGames().catch(() => [] as GameItem[]),
        api.getShutdownTimer().catch(() => null),
        api.getGamingNotes().catch(() => [] as GamingNote[]),
      ]);
      setAudio(aud);
      setSettings(cfg);
      setGameMode(gm);
      setHudActive(hud);
      setFavGames(favs);
      if (timer) setShutdownTimer(timer);
      if (loadedNotes.length > 0 && pendingNotesRef.current === null) {
        setNotes(loadedNotes);
        setActiveNoteId((prev) =>
          loadedNotes.some((n) => n.id === prev) ? prev : loadedNotes[0].id,
        );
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
    const unlistenTimer = api.onShutdownTimerTick(setShutdownTimer);
    const unlistenHud = api.onHudVisibilityChanged(setHudActive);
    const unlistenOpen = api.onOverlayOpened(() => {
      setAnimKey((k) => k + 1);
      refreshControls();
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        flushNotes();
        api.hideOverlayWindow();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      flushNotes();
      if (masterVolTimerRef.current) {
        window.clearTimeout(masterVolTimerRef.current);
        masterVolTimerRef.current = null;
      }
      for (const id of Object.values(appVolTimerRef.current)) {
        window.clearTimeout(id);
      }
      appVolTimerRef.current = {};
      clearInterval(clockTimer);
      window.removeEventListener('keydown', onKeyDown);
      unlistenTel.then((u) => u());
      unlistenCfg.then((u) => u());
      unlistenGm.then((u) => u());
      unlistenTimer.then((u) => u());
      unlistenHud.then((u) => u());
      unlistenOpen.then((u) => u());
    };
  }, [refreshControls, flushNotes]);

  useEffect(() => {
    if (!overlayNotice) return;
    const t = window.setTimeout(() => setOverlayNotice(null), 3500);
    return () => window.clearTimeout(t);
  }, [overlayNotice]);

  const scheduleSaveNotes = (nextNotes: GamingNote[]) => {
    setNotes(nextNotes);
    pendingNotesRef.current = nextNotes;
    if (saveTimeoutRef.current) {
      window.clearTimeout(saveTimeoutRef.current);
    }
    saveTimeoutRef.current = window.setTimeout(() => {
      flushNotes();
    }, 450);
  };

  const activeNote = notes.find((n) => n.id === activeNoteId) ?? notes[0];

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
        <div className="flex min-h-0 flex-1 flex-col">
          {/* Top bar */}
          <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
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
              onClick={() => {
                flushNotes();
                api.hideOverlayWindow();
              }}
              className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-white/10 hover:text-white"
              title="Скрыть (Esc)"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Overlay mode tabs: Панель | Заметки */}
          <div className="mt-2.5 grid grid-cols-2 gap-1 rounded-xl border border-white/8 bg-black/35 p-1 text-xs">
            <button
              onClick={() => setOverlayTab('panel')}
              className={`rounded-lg py-1 font-semibold transition ${
                overlayTab === 'panel'
                  ? 'bg-violet-600/35 text-white'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Панель
            </button>
            <button
              onClick={() => setOverlayTab('notes')}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-1 font-semibold transition ${
                overlayTab === 'notes'
                  ? 'bg-violet-600/35 text-white'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <StickyNote className="h-3.5 w-3.5" />
              Заметки
            </button>
          </div>

          {overlayTab === 'notes' ? (
            /* Gaming Notes Tab */
            <div className="mt-3 flex min-h-0 flex-1 flex-col gap-2.5">
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                {notes.map((n) => (
                  <button
                    key={n.id}
                    onClick={() => setActiveNoteId(n.id)}
                    className={`shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                      n.id === activeNote?.id
                        ? 'bg-violet-600 text-white'
                        : 'border border-white/10 bg-white/5 text-zinc-400 hover:text-white'
                    }`}
                  >
                    {n.title || 'Заметка'}
                  </button>
                ))}
                <button
                  onClick={() => {
                    const created: GamingNote = {
                      id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                      title: `Заметка ${notes.length + 1}`,
                      content: '',
                      updatedAt: Date.now(),
                    };
                    scheduleSaveNotes([...notes, created]);
                    setActiveNoteId(created.id);
                  }}
                  className="shrink-0 rounded-lg border border-violet-500/35 bg-violet-600/15 p-1 text-violet-200 hover:bg-violet-600/30"
                  title="Новая заметка"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>

              {activeNote && (
                <>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={activeNote.title}
                      onChange={(e) =>
                        scheduleSaveNotes(
                          notes.map((n) =>
                            n.id === activeNote.id
                              ? {
                                  ...n,
                                  title: e.target.value,
                                  updatedAt: Date.now(),
                                }
                              : n,
                          ),
                        )
                      }
                      placeholder="Название заметки..."
                      className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black/35 px-3 py-1.5 text-xs font-semibold text-white outline-none focus:border-violet-500/50"
                    />
                    <button
                      onClick={() => {
                        navigator.clipboard.writeText(activeNote.content);
                        setNoteCopied(true);
                        window.setTimeout(() => setNoteCopied(false), 1500);
                      }}
                      className="rounded-xl border border-white/10 bg-white/5 p-1.5 text-zinc-300 hover:text-white"
                      title="Скопировать текст"
                    >
                      {noteCopied ? (
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </button>
                    {notes.length > 1 && (
                      <button
                        onClick={() => {
                          const filtered = notes.filter(
                            (n) => n.id !== activeNote.id,
                          );
                          scheduleSaveNotes(filtered);
                          setActiveNoteId(filtered[0].id);
                        }}
                        className="rounded-xl border border-white/10 bg-white/5 p-1.5 text-zinc-400 hover:text-rose-400"
                        title="Удалить заметку"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>

                  <textarea
                    value={activeNote.content}
                    onChange={(e) =>
                      scheduleSaveNotes(
                        notes.map((n) =>
                          n.id === activeNote.id
                            ? {
                                ...n,
                                content: e.target.value,
                                updatedAt: Date.now(),
                              }
                            : n,
                        ),
                      )
                    }
                    placeholder="Координаты базы, IP сервера, билд, рецепты..."
                    className="min-h-0 flex-1 resize-none rounded-xl border border-white/10 bg-black/35 p-3 text-xs leading-relaxed text-zinc-100 placeholder-zinc-500 outline-none focus:border-violet-500/50"
                  />

                  <div className="flex items-center justify-between text-[10px] text-zinc-500">
                    <span>Сохраняется автоматически</span>
                    {noteSavedHint && (
                      <span className="text-emerald-400">Сохранено ✓</span>
                    )}
                  </div>
                </>
              )}
            </div>
          ) : (
            /* Main Overlay Panel */
            <div className="mt-2.5 flex min-h-0 flex-1 flex-col overflow-y-auto pr-0.5">
              {/* Active shutdown timer banner */}
              {shutdownTimer?.active && (
                <div
                  className={`mb-2.5 flex items-center justify-between rounded-xl border px-3 py-2 text-[11px] ${
                    shutdownTimer.shuttingDown
                      ? 'border-rose-500/50 bg-rose-950/45 text-rose-100'
                      : 'border-amber-500/35 bg-amber-950/30 text-amber-200'
                  }`}
                >
                  <span className="flex items-center gap-1.5">
                    <Timer
                      className={`h-3.5 w-3.5 ${
                        shutdownTimer.shuttingDown ? 'text-rose-400' : 'text-amber-400'
                      }`}
                    />
                    {shutdownTimer.shuttingDown
                      ? `ПК выключится через ${shutdownTimer.remainingSeconds} сек!`
                      : shutdownTimer.mode === 'countdown'
                        ? `Выключение через ${formatCountdown(shutdownTimer.remainingSeconds)}`
                        : `Ждём загрузки (${Math.round(shutdownTimer.currentDownKbps)} КБ/с)`}
                  </span>
                  <button
                    onClick={() => api.cancelShutdownTimer()}
                    className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                      shutdownTimer.shuttingDown
                        ? 'bg-rose-500/30 hover:bg-rose-500/45'
                        : 'bg-amber-500/20 hover:bg-amber-500/35'
                    }`}
                  >
                    Отмена
                  </button>
                </div>
              )}

              {/* Live compact stats */}
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-xl border border-white/8 bg-white/[0.03] p-2.5">
                  <div className="flex items-center gap-1 text-[10px] text-zinc-400">
                    <Cpu className="h-3 w-3 text-violet-400" /> CPU
                  </div>
                  <div className="mt-0.5 text-sm font-bold text-white">
                    {telemetry ? `${telemetry.cpuPercent.toFixed(0)}%` : '—'}
                  </div>
                  {telemetry?.cpuTempC != null && (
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
                    {telemetry?.gpuPercent != null
                      ? `${telemetry.gpuPercent.toFixed(0)}%`
                      : '—'}
                  </div>
                  {telemetry?.gpuTempC != null && (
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
              <div className="mt-2.5 flex items-center justify-between rounded-xl border border-white/8 bg-white/[0.03] px-3 py-2">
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
              <div className="mt-2.5 rounded-xl border border-white/8 bg-white/[0.03] p-3">
                <div className="mb-2 text-xs font-semibold text-white">
                  Микшер громкости
                </div>

                {audio && (
                  <div className="max-h-36 space-y-2.5 overflow-y-auto pr-1">
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => {
                          if (masterVolTimerRef.current) {
                            window.clearTimeout(masterVolTimerRef.current);
                            masterVolTimerRef.current = null;
                          }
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
                          const muted = audio.masterMuted;
                          setAudio({ ...audio, masterVolume: val });
                          if (masterVolTimerRef.current) {
                            window.clearTimeout(masterVolTimerRef.current);
                          }
                          masterVolTimerRef.current = window.setTimeout(() => {
                            api.setMasterVolume(val, muted);
                          }, 55);
                        }}
                        className="roy-slider flex-1"
                      />
                      <span className="w-7 text-right text-[10px] text-zinc-400">
                        {audio.masterVolume}%
                      </span>
                    </div>

                    {audio.sessions.map((s) => (
                      <div key={s.pid} className="flex items-center gap-2">
                        <button
                          onClick={() => {
                            if (appVolTimerRef.current[s.pid]) {
                              window.clearTimeout(appVolTimerRef.current[s.pid]);
                              delete appVolTimerRef.current[s.pid];
                            }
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
                            const pid = s.pid;
                            const muted = s.muted;
                            setAudio({
                              ...audio,
                              sessions: audio.sessions.map((x) =>
                                x.pid === pid ? { ...x, volume: val } : x,
                              ),
                            });
                            if (appVolTimerRef.current[pid]) {
                              window.clearTimeout(appVolTimerRef.current[pid]);
                            }
                            appVolTimerRef.current[pid] = window.setTimeout(() => {
                              api.setAppVolume(pid, val, muted);
                            }, 55);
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
                <div className="mt-2.5 rounded-xl border border-white/8 bg-white/[0.03] p-2.5">
                  <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                    Быстрый запуск
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {favGames.map((g) => (
                      <button
                        key={g.id}
                        onClick={() => api.launchGame(g.launchTarget)}
                        className="flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-600/20 px-2 py-1 text-[11px] font-medium text-emerald-200 hover:bg-emerald-600/35"
                      >
                        <Play className="h-2.5 w-2.5 fill-emerald-300" />
                        <span className="max-w-[95px] truncate">{g.name}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Mini Task Manager */}
              <div className="mt-2.5 rounded-xl border border-white/8 bg-white/[0.03] p-3">
                <div className="mb-2 text-xs font-semibold text-white">
                  Топ процессов
                </div>
                <div className="space-y-1.5">
                  {(telemetry?.topProcesses ?? []).slice(0, 5).map((p) => (
                    <div
                      key={p.pid}
                      className="flex items-center justify-between text-[11px]"
                    >
                      <span className="w-32 truncate text-zinc-200">
                        {p.name}
                      </span>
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
          )}
        </div>

        {/* Overlay Toast Notice */}
        {overlayNotice && (
          <div className="mt-2 rounded-xl border border-violet-500/35 bg-violet-950/50 px-3 py-1.5 text-[11px] text-violet-100">
            {overlayNotice}
          </div>
        )}

        {/* Bottom quick actions */}
        <div className="mt-3 grid grid-cols-2 gap-2 border-t border-white/10 pt-2.5">
          <button
            disabled={togglingGm}
            onClick={async () => {
              if (togglingGm) return;
              setTogglingGm(true);
              try {
                const next = await api.setGameMode(!gameMode.active);
                setGameMode(next);
                if (next.summary) setOverlayNotice(next.summary);
              } finally {
                setTogglingGm(false);
              }
            }}
            className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold transition disabled:opacity-60 ${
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
            onClick={() => {
              flushNotes();
              api.hideOverlayWindow();
              window.setTimeout(() => {
                api
                  .toggleBorderlessWindow()
                  .then((msg) => setOverlayNotice(msg))
                  .catch((err) => setOverlayNotice(String(err)));
              }, 220);
            }}
            className="flex items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-white/5 py-2 text-xs font-medium text-zinc-200 hover:bg-white/10"
            title="Перевести игру в полный экран без рамок (Ctrl+Alt+F)"
          >
            <Maximize2 className="h-3.5 w-3.5 text-violet-400" />
            Без рамок
          </button>

          <button
            onClick={() => {
              flushNotes();
              api.hideOverlayWindow();
              api.showMainWindow();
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
