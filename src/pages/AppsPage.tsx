import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  AlertTriangle,
} from 'lucide-react';
import {
  api,
  AppActionProgress,
  AppStatusInfo,
  CatalogApp,
} from '../lib/api';

const CATEGORIES = [
  { id: 'all', label: 'Все' },
  { id: 'games', label: 'Игровые лаунчеры' },
  { id: 'social', label: 'Общение и стриминг' },
  { id: 'network', label: 'Сеть и приватность' },
  { id: 'office', label: 'Офис и творчество' },
  { id: 'browsers', label: 'Браузеры' },
  { id: 'media', label: 'Медиа и файлы' },
  { id: 'system', label: 'Для ПК и драйверы' },
];

type FilterTab = 'all' | 'installed' | 'updates';

export function AppsPage() {
  const [apps, setApps] = useState<CatalogApp[]>([]);
  const [statuses, setStatuses] = useState<Record<string, AppStatusInfo>>({});
  const [progressMap, setProgressMap] = useState<
    Record<string, AppActionProgress>
  >({});
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [filterTab, setFilterTab] = useState<FilterTab>('all');
  const [scanning, setScanning] = useState(true);
  const [updatingAll, setUpdatingAll] = useState(false);

  const refreshAll = useCallback(async () => {
    setScanning(true);
    try {
      const [cat, statList] = await Promise.all([
        api.getCatalog(),
        api.scanInstalledAndUpdates(),
      ]);
      setApps(cat.apps);
      const map: Record<string, AppStatusInfo> = {};
      for (const s of statList) {
        map[s.id] = s;
      }
      setStatuses(map);
    } catch {
      // keep previous state if scan fails
    } finally {
      setScanning(false);
    }
  }, []);

  useEffect(() => {
    refreshAll();
    const unlistenPromise = api.onAppProgress((prog) => {
      setProgressMap((prev) => ({ ...prev, [prog.appId]: prog }));
      if (prog.stage === 'done') {
        setTimeout(() => {
          api.scanInstalledAndUpdates().then((list) => {
            const map: Record<string, AppStatusInfo> = {};
            for (const s of list) map[s.id] = s;
            setStatuses(map);
          });
        }, 700);
      }
    });
    return () => {
      unlistenPromise.then((u) => u());
    };
  }, [refreshAll]);

  const updatesCount = useMemo(
    () => Object.values(statuses).filter((s) => s.hasUpdate).length,
    [statuses],
  );

  const installedCount = useMemo(
    () => Object.values(statuses).filter((s) => s.installed).length,
    [statuses],
  );

  const filteredApps = useMemo(() => {
    const q = search.trim().toLowerCase();
    return apps.filter((app) => {
      if (category !== 'all' && app.category !== category) return false;
      const st = statuses[app.id];
      if (filterTab === 'installed' && !st?.installed) return false;
      if (filterTab === 'updates' && !st?.hasUpdate) return false;
      if (q) {
        const hay = `${app.name} ${app.description} ${app.publisher}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [apps, category, filterTab, search, statuses]);

  const handleInstall = async (id: string) => {
    setProgressMap((prev) => ({
      ...prev,
      [id]: {
        appId: id,
        stage: 'working',
        percent: 12,
        message: 'Подготовка установки...',
        vpnHint: false,
      },
    }));
    try {
      await api.installApp(id);
    } catch {
      // handled via progress event
    }
  };

  const handleUpdate = async (id: string) => {
    setProgressMap((prev) => ({
      ...prev,
      [id]: {
        appId: id,
        stage: 'working',
        percent: 15,
        message: 'Обновление программы...',
        vpnHint: false,
      },
    }));
    try {
      await api.updateApp(id);
    } catch {
      // handled via progress event
    }
  };

  const handleUninstall = async (id: string) => {
    setProgressMap((prev) => ({
      ...prev,
      [id]: {
        appId: id,
        stage: 'working',
        percent: 30,
        message: 'Удаление программы...',
        vpnHint: false,
      },
    }));
    try {
      await api.uninstallApp(id);
    } catch {
      // handled via progress event
    }
  };

  const handleUpdateAll = async () => {
    const ids = Object.values(statuses)
      .filter((s) => s.hasUpdate)
      .map((s) => s.id);
    if (ids.length === 0) return;
    setUpdatingAll(true);
    try {
      await api.updateAllApps(ids);
      await refreshAll();
    } finally {
      setUpdatingAll(false);
    }
  };

  return (
    <div className="flex h-full flex-col gap-5">
      {/* Header row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-white">
            Центр приложений
          </h2>
          <p className="mt-0.5 text-xs text-zinc-400">
            Проверенные официальные установщики без лишней рекламы и вирусов
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          {updatesCount > 0 && (
            <button
              onClick={handleUpdateAll}
              disabled={updatingAll}
              className="flex items-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-rose-600 px-4 py-2 text-xs font-semibold text-white shadow-lg shadow-violet-900/30 transition hover:brightness-110 disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {updatingAll
                ? 'Обновление...'
                : `Обновить всё (${updatesCount})`}
            </button>
          )}

          <button
            onClick={refreshAll}
            disabled={scanning}
            className="flex items-center gap-2 rounded-xl border border-white/10 bg-[#12101B] px-3.5 py-2 text-xs font-medium text-zinc-200 transition hover:border-violet-500/40 hover:bg-[#191625] disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 text-violet-400 ${
                scanning ? 'animate-spin' : ''
              }`}
            />
            {scanning ? 'Проверка...' : 'Проверить статус'}
          </button>
        </div>
      </div>

      {/* Search & status filter bar */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-[240px] flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Поиск программ: Steam, LibreOffice, Happ, DuckDuckGo, Discord..."
            className="w-full rounded-xl border border-white/10 bg-[#0D0C14] py-2.5 pl-10 pr-4 text-sm text-white placeholder-zinc-500 outline-none transition focus:border-violet-500/60"
          />
        </div>

        <div className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#0D0C14] p-1">
          <button
            onClick={() => setFilterTab('all')}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              filterTab === 'all'
                ? 'bg-violet-600/25 text-violet-200'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Все ({apps.length})
          </button>
          <button
            onClick={() => setFilterTab('installed')}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              filterTab === 'installed'
                ? 'bg-violet-600/25 text-violet-200'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Установленные ({installedCount})
          </button>
          <button
            onClick={() => setFilterTab('updates')}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              filterTab === 'updates'
                ? 'bg-rose-600/25 text-rose-200'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Обновления
            {updatesCount > 0 && (
              <span className="rounded-full bg-rose-500 px-1.5 py-0.5 text-[10px] font-bold text-white">
                {updatesCount}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Category pills */}
      <div className="flex flex-wrap gap-1.5">
        {CATEGORIES.map((cat) => (
          <button
            key={cat.id}
            onClick={() => setCategory(cat.id)}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              category === cat.id
                ? 'border border-violet-500/50 bg-violet-600/20 text-white'
                : 'border border-white/6 bg-[#0D0C14] text-zinc-400 hover:border-white/15 hover:text-zinc-200'
            }`}
          >
            {cat.label}
          </button>
        ))}
      </div>

      {/* Apps grid */}
      <div className="grid flex-1 grid-cols-1 gap-3.5 overflow-y-auto pr-1 md:grid-cols-2 xl:grid-cols-3">
        {filteredApps.map((app) => {
          const st = statuses[app.id];
          const prog = progressMap[app.id];
          const isBusy =
            prog &&
            (prog.stage === 'downloading' ||
              prog.stage === 'installing' ||
              prog.stage === 'working');

          return (
            <div
              key={app.id}
              className={`group flex flex-col justify-between rounded-2xl border p-4 transition ${
                st?.hasUpdate
                  ? 'border-rose-500/35 bg-[#120F1A] hover:border-rose-500/60'
                  : 'border-white/8 bg-[#0D0C14] hover:border-violet-500/35 hover:bg-[#110F1B]'
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/12 text-xs font-bold tracking-wider text-white shadow-inner"
                      style={{
                        background: `linear-gradient(135deg, ${app.accentColor}44, #09080E)`,
                      }}
                    >
                      {app.iconText}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <h3 className="truncate text-sm font-semibold text-white">
                          {app.name}
                        </h3>
                        <span title="Проверенный официальный источник">
                          <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-violet-400" />
                        </span>
                      </div>
                      <p className="truncate text-[11px] text-zinc-500">
                        {app.publisher}
                        {st?.installedVersion ? ` · v${st.installedVersion}` : ''}
                      </p>
                    </div>
                  </div>

                  <button
                    onClick={() => api.openExternal(app.website)}
                    className="rounded-lg p-1.5 text-zinc-500 transition hover:bg-white/5 hover:text-zinc-200"
                    title="Открыть официальный сайт"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </button>
                </div>

                <p className="mt-3 line-clamp-2 text-xs leading-relaxed text-zinc-400">
                  {app.description}
                </p>
              </div>

              <div className="mt-4">
                {prog && prog.stage !== 'done' && (
                  <div className="mb-3">
                    {prog.stage === 'error' ? (
                      <div className="rounded-xl border border-rose-500/30 bg-rose-950/30 p-2.5 text-[11px] text-rose-200">
                        <div className="flex items-start gap-2">
                          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                          <span>{prog.error || prog.message}</span>
                        </div>
                      </div>
                    ) : (
                      <div>
                        <div className="mb-1 flex items-center justify-between text-[11px] text-violet-300">
                          <span>{prog.message}</span>
                          {prog.percent !== undefined && (
                            <span>{prog.percent}%</span>
                          )}
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-violet-500 to-rose-500 transition-all duration-300"
                            style={{ width: `${prog.percent ?? 35}%` }}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <div className="flex items-center justify-between gap-2">
                  {st?.hasUpdate ? (
                    <>
                      <button
                        onClick={() => handleUpdate(app.id)}
                        disabled={isBusy}
                        className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-violet-600 to-rose-600 px-3 py-2 text-xs font-semibold text-white transition hover:brightness-110 disabled:opacity-50"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        Обновить{' '}
                        {st.availableVersion ? `до ${st.availableVersion}` : ''}
                      </button>
                      <button
                        onClick={() => handleUninstall(app.id)}
                        disabled={isBusy}
                        className="rounded-xl border border-white/10 bg-white/5 p-2 text-zinc-400 transition hover:border-rose-500/40 hover:text-rose-400 disabled:opacity-50"
                        title="Удалить программу"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </>
                  ) : st?.installed ? (
                    <>
                      <div className="flex flex-1 items-center gap-1.5 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-300">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Установлено
                      </div>
                      <button
                        onClick={() => handleUninstall(app.id)}
                        disabled={isBusy}
                        className="rounded-xl border border-white/10 bg-white/5 p-2 text-zinc-400 transition hover:border-rose-500/40 hover:text-rose-400 disabled:opacity-50"
                        title="Удалить программу"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </>
                  ) : (
                    <button
                      onClick={() => handleInstall(app.id)}
                      disabled={isBusy}
                      className="flex w-full items-center justify-center gap-2 rounded-xl border border-violet-500/35 bg-violet-600/20 px-3 py-2 text-xs font-semibold text-violet-100 transition hover:bg-violet-600/35 disabled:opacity-50"
                    >
                      <Download className="h-3.5 w-3.5" />
                      {prog?.stage === 'error' ? 'Повторить' : 'Установить'}
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
