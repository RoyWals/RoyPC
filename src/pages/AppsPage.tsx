import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  FolderOpen,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  api,
  AppActionProgress,
  AppStatusInfo,
  CatalogApp,
} from '../lib/api';
import type { AppQueueJob } from '../windows/MainShell';

const CATEGORIES = [
  { id: 'all', label: 'Все' },
  { id: 'games', label: 'Игровые лаунчеры' },
  { id: 'social', label: 'Общение и стриминг' },
  { id: 'network', label: 'Сеть и приватность' },
  { id: 'office', label: 'Офис и код' },
  { id: 'creative', label: 'Монтаж, музыка и дизайн' },
  { id: 'browsers', label: 'Браузеры' },
  { id: 'media', label: 'Медиа и файлы' },
  { id: 'system', label: 'Для ПК и драйверы' },
];

type FilterTab = 'all' | 'installed' | 'updates';

interface AppsPageProps {
  apps: CatalogApp[];
  statuses: Record<string, AppStatusInfo>;
  scanning: boolean;
  progressMap: Record<string, AppActionProgress>;
  queue: AppQueueJob[];
  activeJob: AppQueueJob | null;
  onRefresh: () => void;
  onEnqueue: (appId: string, type: 'install' | 'update' | 'uninstall') => void;
  onUpdateAll: () => void;
  onCancelQueued: (appId: string) => void;
}

export function AppsPage({
  apps,
  statuses,
  scanning,
  progressMap,
  queue,
  activeJob,
  onRefresh,
  onEnqueue,
  onUpdateAll,
  onCancelQueued,
}: AppsPageProps) {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [filterTab, setFilterTab] = useState<FilterTab>('all');
  const [confirmUninstall, setConfirmUninstall] = useState<CatalogApp | null>(
    null,
  );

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

        <div className="flex flex-wrap items-center gap-2">
          {updatesCount > 0 && (
            <button
              onClick={onUpdateAll}
              className="flex items-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-rose-600 px-4 py-2 text-xs font-semibold text-white shadow-lg shadow-violet-900/30 transition hover:brightness-110"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Обновить всё ({updatesCount})
            </button>
          )}

          <button
            onClick={() => api.openDownloadsFolder()}
            className="flex items-center gap-2 rounded-xl border border-white/10 bg-[#12101B] px-3 py-2 text-xs font-medium text-zinc-300 transition hover:border-violet-500/40 hover:text-white"
            title="Открыть папку скачанных установщиков"
          >
            <FolderOpen className="h-3.5 w-3.5 text-violet-400" />
            Загрузки
          </button>

          <button
            onClick={onRefresh}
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
            placeholder="Поиск программ: Steam, Shotcut, FL Studio, Happ, DuckDuckGo..."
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
          const isActive = activeJob?.appId === app.id;
          const isQueued = queue.some((j) => j.appId === app.id);
          const isBusy =
            isActive ||
            (prog &&
              (prog.stage === 'downloading' ||
                prog.stage === 'installing' ||
                prog.stage === 'working'));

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
                        <div className="mb-1 flex items-center justify-between gap-2 text-[11px] text-violet-300">
                          <span className="truncate">{prog.message}</span>
                          <div className="flex shrink-0 items-center gap-2">
                            {prog.percent != null && <span>{prog.percent}%</span>}
                            {isActive && (
                              <button
                                onClick={() => api.cancelActiveAppAction()}
                                className="rounded px-1.5 py-0.5 text-[10px] font-semibold text-rose-300 hover:bg-rose-500/20"
                                title="Прервать текущую операцию"
                              >
                                Прервать
                              </button>
                            )}
                          </div>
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
                  {isQueued ? (
                    <>
                      <div className="flex flex-1 items-center gap-1.5 rounded-xl border border-violet-500/30 bg-violet-600/15 px-3 py-2 text-xs font-medium text-violet-200">
                        <Clock className="h-3.5 w-3.5" />
                        В очереди...
                      </div>
                      <button
                        onClick={() => onCancelQueued(app.id)}
                        className="flex items-center gap-1 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs text-zinc-300 transition hover:border-rose-500/40 hover:text-rose-300"
                      >
                        <X className="h-3.5 w-3.5" /> Отменить
                      </button>
                    </>
                  ) : st?.hasUpdate ? (
                    <>
                      <button
                        onClick={() => onEnqueue(app.id, 'update')}
                        disabled={isBusy}
                        className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-violet-600 to-rose-600 px-3 py-2 text-xs font-semibold text-white transition hover:brightness-110 disabled:opacity-50"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        Обновить{' '}
                        {st.availableVersion ? `до ${st.availableVersion}` : ''}
                      </button>
                      <button
                        onClick={() => setConfirmUninstall(app)}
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
                        onClick={() => setConfirmUninstall(app)}
                        disabled={isBusy}
                        className="rounded-xl border border-white/10 bg-white/5 p-2 text-zinc-400 transition hover:border-rose-500/40 hover:text-rose-400 disabled:opacity-50"
                        title="Удалить программу"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </>
                  ) : app.installType === 'web_page' ? (
                    <button
                      onClick={() => api.openExternal(app.website)}
                      className="flex w-full items-center justify-center gap-2 rounded-xl border border-violet-500/35 bg-violet-600/20 px-3 py-2 text-xs font-semibold text-violet-100 transition hover:bg-violet-600/35"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Скачать с сайта
                    </button>
                  ) : (
                    <button
                      onClick={() => onEnqueue(app.id, 'install')}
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

      {/* Delete Confirmation Modal */}
      {confirmUninstall && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-2xl border border-rose-500/35 bg-[#0D0C14] p-5 shadow-2xl">
            <h3 className="text-sm font-bold text-white">
              Удалить {confirmUninstall.name}?
            </h3>
            <p className="mt-2 text-xs leading-relaxed text-zinc-400">
              Программа будет удалена с компьютера. Вы всегда сможете установить её снова в 1 клик.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                onClick={() => setConfirmUninstall(null)}
                className="rounded-xl border border-white/10 px-3.5 py-2 text-xs font-medium text-zinc-300 hover:bg-white/5"
              >
                Отмена
              </button>
              <button
                onClick={() => {
                  onEnqueue(confirmUninstall.id, 'uninstall');
                  setConfirmUninstall(null);
                }}
                className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500"
              >
                Удалить
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
