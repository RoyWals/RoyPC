import { useEffect, useState } from 'react';
import {
  Flame,
  Globe,
  Maximize2,
  Power,
  RefreshCw,
  Rocket,
  Timer,
  Wifi,
  Zap,
} from 'lucide-react';
import {
  api,
  AppSettings,
  formatHotkeyDisplay,
  GameModeStatus,
  PingCheckReport,
  ShutdownTimerState,
  StartupItem,
} from '../lib/api';

interface ToolsPageProps {
  settings: AppSettings;
  onSaveSettings: (next: AppSettings) => Promise<void>;
}

function formatCountdown(secs: number): string {
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h > 0) {
    return `${h} ч ${String(m).padStart(2, '0')} мин ${String(s).padStart(2, '0')} сек`;
  }
  return `${m} мин ${String(s).padStart(2, '0')} сек`;
}

export function ToolsPage({ settings, onSaveSettings }: ToolsPageProps) {
  const [gameMode, setGameMode] = useState<GameModeStatus>({
    active: false,
    closedApps: [],
  });
  const [startup, setStartup] = useState<StartupItem[]>([]);
  const [pingReport, setPingReport] = useState<PingCheckReport | null>(null);
  const [pingLoading, setPingLoading] = useState(false);
  const [flushMsg, setFlushMsg] = useState<string | null>(null);
  const [appsInput, setAppsInput] = useState(
    settings.gameModeAppsToClose.join(', '),
  );
  const [appsSaved, setAppsSaved] = useState(false);
  const [togglingGm, setTogglingGm] = useState(false);
  const [shutdownTimer, setShutdownTimer] = useState<ShutdownTimerState | null>(
    null,
  );
  const [customMinutes, setCustomMinutes] = useState('45');

  useEffect(() => {
    setAppsInput(settings.gameModeAppsToClose.join(', '));
  }, [settings.gameModeAppsToClose]);

  useEffect(() => {
    api.getGameModeState().then(setGameMode).catch(() => {});
    api.getStartupItems().then(setStartup).catch(() => {});
    api.getShutdownTimer().then(setShutdownTimer).catch(() => {});
    const unlistenGm = api.onGameModeChanged(setGameMode);
    const unlistenTimer = api.onShutdownTimerTick(setShutdownTimer);
    return () => {
      unlistenGm.then((u) => u());
      unlistenTimer.then((u) => u());
    };
  }, []);

  const toggleGameMode = async () => {
    if (togglingGm) return;
    setTogglingGm(true);
    try {
      const next = await api.setGameMode(!gameMode.active);
      setGameMode(next);
    } finally {
      setTogglingGm(false);
    }
  };

  const saveCloseList = async () => {
    const list = appsInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    await onSaveSettings({ ...settings, gameModeAppsToClose: list });
    setAppsSaved(true);
    window.setTimeout(() => setAppsSaved(false), 1800);
  };

  const handleStartupToggle = async (item: StartupItem) => {
    const nextEnabled = !item.enabled;
    await api.toggleStartupItem(item.id, nextEnabled);
    setStartup((prev) =>
      prev.map((x) => (x.id === item.id ? { ...x, enabled: nextEnabled } : x)),
    );
  };

  const handlePing = async () => {
    setPingLoading(true);
    try {
      const rep = await api.runPingCheck();
      setPingReport(rep);
    } finally {
      setPingLoading(false);
    }
  };

  const handleFlush = async () => {
    setFlushMsg(null);
    try {
      const msg = await api.flushNetwork();
      setFlushMsg(msg);
    } catch (e) {
      setFlushMsg(String(e));
    }
  };

  return (
    <div className="flex h-full flex-col gap-5 overflow-y-auto pr-1">
      <div>
        <h2 className="text-xl font-bold tracking-tight text-white">
          Утилиты и оптимизация
        </h2>
        <p className="mt-0.5 text-xs text-zinc-400">
          Игровой режим, таймер выключения, автозагрузка и диагностика сети
        </p>
      </div>

      {/* Game Mode + Network side by side */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Game Mode */}
        <div className="flex flex-col justify-between rounded-2xl border border-violet-500/25 bg-gradient-to-br from-[#13101E] to-[#0B0A11] p-5">
          <div>
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div
                  className={`flex h-10 w-10 items-center justify-center rounded-xl ${
                    gameMode.active
                      ? 'bg-rose-500/20 text-rose-400'
                      : 'bg-violet-500/20 text-violet-300'
                  }`}
                >
                  <Flame className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white">
                    Игровой режим
                  </h3>
                  <p className="text-xs text-zinc-400">
                    Макс. производительность питания + закрытие лишних программ
                  </p>
                </div>
              </div>

              <button
                onClick={toggleGameMode}
                disabled={togglingGm}
                className={`rounded-xl px-4 py-2 text-xs font-semibold transition disabled:opacity-60 ${
                  gameMode.active
                    ? 'bg-rose-600 text-white hover:bg-rose-500'
                    : 'bg-violet-600 text-white hover:bg-violet-500'
                }`}
              >
                {gameMode.active ? 'Выключить' : 'Включить'}
              </button>
            </div>

            <div className="mt-4">
              <label className="block text-[11px] font-medium text-zinc-400">
                Какие программы закрывать при включении (через запятую):
              </label>
              <div className="mt-1.5 flex gap-2">
                <input
                  type="text"
                  value={appsInput}
                  onChange={(e) => setAppsInput(e.target.value)}
                  className="flex-1 rounded-xl border border-white/10 bg-black/35 px-3 py-2 text-xs text-white outline-none focus:border-violet-500/50"
                />
                <button
                  onClick={saveCloseList}
                  className="rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-white/10"
                >
                  {appsSaved ? 'Сохранено ✓' : 'Сохранить'}
                </button>
              </div>
            </div>
          </div>

          {gameMode.active && (
            <div className="mt-3 rounded-xl border border-rose-500/25 bg-rose-950/20 px-3 py-2 text-xs text-rose-200">
              {gameMode.summary ||
                (gameMode.closedApps.length > 0
                  ? `Питание: Максимум · Закрыты: ${gameMode.closedApps.join(', ')}`
                  : 'Питание переключено на максимум.')}
            </div>
          )}
        </div>

        {/* Network utilities (Ping + Flush) */}
        <div className="flex flex-col justify-between rounded-2xl border border-white/8 bg-[#0D0C14] p-5">
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-300">
                  <Wifi className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white">
                    Проверка пинга и сети
                  </h3>
                  <p className="text-xs text-zinc-400">
                    Сразу видно, тормозит сама сеть или зарубежные серверы
                  </p>
                </div>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap gap-2">
              <button
                onClick={handlePing}
                disabled={pingLoading}
                className="flex items-center gap-2 rounded-xl border border-violet-500/35 bg-violet-600/20 px-3.5 py-2 text-xs font-semibold text-violet-100 transition hover:bg-violet-600/30 disabled:opacity-50"
              >
                <Globe
                  className={`h-3.5 w-3.5 ${pingLoading ? 'animate-spin' : ''}`}
                />
                {pingLoading ? 'Измерение...' : 'Проверить пинг'}
              </button>

              <button
                onClick={handleFlush}
                className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3.5 py-2 text-xs font-medium text-zinc-200 transition hover:bg-white/10"
              >
                <Zap className="h-3.5 w-3.5 text-amber-400" />
                Освежить сеть
              </button>
            </div>

            {flushMsg && (
              <div className="mt-2.5 text-xs text-emerald-300">{flushMsg}</div>
            )}

            {pingReport && (
              <div className="mt-3 space-y-2">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {pingReport.targets.map((t) => (
                    <div
                      key={t.host}
                      className="rounded-xl border border-white/6 bg-black/30 px-2.5 py-2"
                    >
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-medium text-zinc-200">
                          {t.label}
                        </span>
                        <span className="text-[10px] text-zinc-500">
                          {t.region}
                        </span>
                      </div>
                      <div
                        className={`mt-0.5 text-xs font-bold ${
                          !t.reachable
                            ? 'text-rose-400'
                            : (t.latencyMs ?? 0) < 70
                              ? 'text-emerald-400'
                              : 'text-amber-300'
                        }`}
                      >
                        {t.reachable ? `${t.latencyMs} мс` : 'Нет ответа'}
                      </div>
                    </div>
                  ))}
                </div>
                <p className="text-[11px] text-zinc-400">
                  {pingReport.summary}
                </p>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Shutdown Timer + Borderless Fullscreen Tip */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* PC Shutdown Timer */}
        <div className="rounded-2xl border border-white/8 bg-[#0D0C14] p-5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/15 text-amber-300">
              <Timer className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white">
                Таймер выключения ПК
              </h3>
              <p className="text-xs text-zinc-400">
                Выключить компьютер по таймеру или когда игра докачается
              </p>
            </div>
          </div>

          {shutdownTimer?.active ? (
            <div
              className={`mt-4 rounded-xl border p-3.5 ${
                shutdownTimer.shuttingDown
                  ? 'border-rose-500/50 bg-rose-950/40'
                  : 'border-amber-500/35 bg-amber-950/25'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div
                    className={`text-xs font-bold ${
                      shutdownTimer.shuttingDown ? 'text-rose-200' : 'text-amber-200'
                    }`}
                  >
                    {shutdownTimer.shuttingDown
                      ? `ПК выключится через ${shutdownTimer.remainingSeconds} сек!`
                      : shutdownTimer.mode === 'countdown'
                        ? `Выключение через ${formatCountdown(shutdownTimer.remainingSeconds)}`
                        : 'Ждём окончания загрузки'}
                  </div>
                  {shutdownTimer.shuttingDown ? (
                    <div className="mt-0.5 text-[11px] text-rose-200/80">
                      Нажмите «Отменить», чтобы прервать выключение.
                    </div>
                  ) : (
                    shutdownTimer.mode === 'download_finish' && (
                      <div className="mt-0.5 text-[11px] text-zinc-300">
                        Скорость сейчас: {Math.round(shutdownTimer.currentDownKbps)} КБ/с
                        {shutdownTimer.lowSpeedSeconds > 0
                          ? ` · загрузка не активна: выключение через ${180 - shutdownTimer.lowSpeedSeconds} сек`
                          : ' · идёт скачивание'}
                      </div>
                    )
                  )}
                </div>
                <button
                  onClick={() => api.cancelShutdownTimer()}
                  className="rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-500"
                >
                  Отменить
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-4 space-y-2.5">
              <div className="flex flex-wrap gap-2">
                {[
                  { min: 30, label: '30 мин' },
                  { min: 60, label: '1 час' },
                  { min: 120, label: '2 часа' },
                ].map((p) => (
                  <button
                    key={p.min}
                    onClick={() => api.startShutdownCountdown(p.min)}
                    className="rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-violet-500/40 hover:bg-violet-600/20"
                  >
                    {p.label}
                  </button>
                ))}
                <div className="flex items-center gap-1">
                  <input
                    type="number"
                    min={1}
                    max={720}
                    value={customMinutes}
                    onChange={(e) => setCustomMinutes(e.target.value)}
                    className="w-16 rounded-xl border border-white/10 bg-black/35 px-2.5 py-1.5 text-xs text-white outline-none"
                  />
                  <button
                    onClick={() =>
                      api.startShutdownCountdown(
                        Math.round(
                          Math.min(1440, Math.max(1, Number(customMinutes) || 30)),
                        ),
                      )
                    }
                    className="rounded-xl border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs text-zinc-200 hover:bg-white/10"
                  >
                    мин
                  </button>
                </div>
              </div>

              <button
                onClick={() => api.startShutdownOnDownloadDone(200)}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-violet-500/35 bg-violet-600/20 py-2 text-xs font-semibold text-violet-100 hover:bg-violet-600/35"
              >
                <Power className="h-3.5 w-3.5" />
                Выключить ПК, когда докачается игра
              </button>
            </div>
          )}
        </div>

        {/* Borderless Fullscreen info card */}
        <div className="flex flex-col justify-between rounded-2xl border border-white/8 bg-[#0D0C14] p-5">
          <div>
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-500/15 text-violet-300">
                <Maximize2 className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-white">
                  Полный экран без рамок (вместо F11)
                </h3>
                <p className="text-xs text-zinc-400">
                  Убирает рамку и нижнюю панель задач, оставляя шторку поверх игры
                </p>
              </div>
            </div>
            <p className="mt-3 text-xs leading-relaxed text-zinc-400">
              Если в Minecraft (Cristalix, GribLand, TLauncher) или другой игре
              нажать обычное F11, Windows отключает показ оверлеев. Переключите
              игру в оконный режим и нажмите{' '}
              <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-violet-200">
                {formatHotkeyDisplay(settings.hotkeyBorderless)}
              </span>{' '}
              — окно растянется на весь экран без нижней панели задач, а шторка и
              Mini-HUD будут работать идеально.
            </p>
          </div>
        </div>
      </div>

      {/* Startup manager */}
      <div className="rounded-2xl border border-white/8 bg-[#0D0C14] p-5">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Rocket className="h-4 w-4 text-violet-400" />
            <div>
              <h3 className="text-sm font-bold text-white">
                Автозагрузка Windows
              </h3>
              <p className="text-[11px] text-zinc-400">
                Отключите лишние программы, чтобы ПК запускался быстрее
              </p>
            </div>
          </div>

          <button
            onClick={() => api.getStartupItems().then(setStartup)}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/5 hover:text-white"
            title="Обновить список"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>

        {startup.length === 0 ? (
          <div className="py-6 text-center text-xs text-zinc-500">
            Программ в пользовательской автозагрузке не найдено.
          </div>
        ) : (
          <div className="divide-y divide-white/5">
            {startup.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-4 py-2.5"
              >
                <div className="min-w-0">
                  <div className="truncate text-xs font-semibold text-zinc-200">
                    {item.name}
                  </div>
                  <div className="truncate text-[11px] text-zinc-500">
                    {item.command}
                  </div>
                </div>
                <button
                  onClick={() => handleStartupToggle(item)}
                  className={`flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition ${
                    item.enabled
                      ? 'border border-emerald-500/30 bg-emerald-500/15 text-emerald-300'
                      : 'border border-white/10 bg-white/5 text-zinc-400'
                  }`}
                >
                  <Power className="h-3 w-3" />
                  {item.enabled ? 'Включено' : 'Отключено'}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
