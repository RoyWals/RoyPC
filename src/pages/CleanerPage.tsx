import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  api,
  AppSettings,
  CleanerCategory,
  CleanerResult,
  formatBytes,
} from '../lib/api';

interface CleanerPageProps {
  settings: AppSettings;
  onSaveSettings: (next: AppSettings) => Promise<void>;
}

const AGE_PRESETS = [
  { days: 30, label: '1 месяц' },
  { days: 60, label: '2 месяца' },
  { days: 90, label: '3 месяца' },
];

export function CleanerPage({ settings, onSaveSettings }: CleanerPageProps) {
  const [categories, setCategories] = useState<CleanerCategory[]>([]);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [scanning, setScanning] = useState(true);
  const [cleaning, setCleaning] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [result, setResult] = useState<CleanerResult | null>(null);

  const scan = useCallback(async (days: number) => {
    setScanning(true);
    setResult(null);
    try {
      const [cats, admin] = await Promise.all([
        api.scanCleaner(days),
        api.isElevated(),
      ]);
      setCategories(cats);
      setIsAdmin(admin);
      const nextSel: Record<string, boolean> = {};
      for (const c of cats) {
        nextSel[c.id] = c.recommended && (!c.requiresAdmin || admin);
      }
      setSelected(nextSel);
    } finally {
      setScanning(false);
    }
  }, []);

  useEffect(() => {
    scan(settings.nvidiaCleanupDays);
  }, [scan, settings.nvidiaCleanupDays]);

  const totalSelectedBytes = useMemo(
    () =>
      categories
        .filter((c) => selected[c.id])
        .reduce((acc, c) => acc + c.sizeBytes, 0),
    [categories, selected],
  );

  const handleAgeChange = async (days: number) => {
    await onSaveSettings({ ...settings, nvidiaCleanupDays: days });
  };

  const handleClean = async () => {
    const ids = categories.filter((c) => selected[c.id]).map((c) => c.id);
    if (ids.length === 0) return;
    setCleaning(true);
    try {
      const res = await api.runCleaner(ids, settings.nvidiaCleanupDays);
      setResult(res);
      const updated = await api.scanCleaner(settings.nvidiaCleanupDays);
      setCategories(updated);
    } finally {
      setCleaning(false);
    }
  };

  return (
    <div className="flex h-full flex-col gap-5 overflow-y-auto pr-1">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-white">
            Умная очистка ПК
          </h2>
          <p className="mt-0.5 text-xs text-zinc-400">
            Безопасное удаление временных файлов, кэша программ и устаревших файлов NVIDIA
          </p>
        </div>

        <button
          onClick={() => scan(settings.nvidiaCleanupDays)}
          disabled={scanning || cleaning}
          className="flex items-center gap-2 rounded-xl border border-white/10 bg-[#12101B] px-3.5 py-2 text-xs font-medium text-zinc-200 transition hover:border-violet-500/40 disabled:opacity-50"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 text-violet-400 ${
              scanning ? 'animate-spin' : ''
            }`}
          />
          {scanning ? 'Анализ...' : 'Проверить снова'}
        </button>
      </div>

      {/* NVIDIA age selector */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-violet-500/20 bg-[#100E19] p-4">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-violet-600/20 text-violet-300">
            <Clock className="h-4 w-4" />
          </div>
          <div>
            <div className="text-xs font-semibold text-white">
              Порог давности для файлов и кэша NVIDIA
            </div>
            <div className="text-[11px] text-zinc-400">
              Свежие файлы не трогаем — предлагаем чистить только то, что лежит дольше выбранного срока
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#08070C] p-1">
          {AGE_PRESETS.map((p) => (
            <button
              key={p.days}
              onClick={() => handleAgeChange(p.days)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                settings.nvidiaCleanupDays === p.days
                  ? 'bg-violet-600 text-white'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {/* Categories */}
      <div className="space-y-2.5">
        {categories.map((cat) => {
          const locked = cat.requiresAdmin && !isAdmin;
          const checked = !!selected[cat.id];
          return (
            <label
              key={cat.id}
              className={`flex cursor-pointer items-center justify-between gap-4 rounded-2xl border p-4 transition ${
                locked
                  ? 'border-white/5 bg-[#0A0910] opacity-75'
                  : checked
                    ? 'border-violet-500/40 bg-[#120F1C]'
                    : 'border-white/8 bg-[#0D0C14] hover:border-white/15'
              }`}
            >
              <div className="flex items-start gap-3.5">
                <input
                  type="checkbox"
                  disabled={locked}
                  checked={checked}
                  onChange={(e) =>
                    setSelected((prev) => ({
                      ...prev,
                      [cat.id]: e.target.checked,
                    }))
                  }
                  className="mt-1 h-4 w-4 accent-violet-500"
                />
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-white">
                      {cat.title}
                    </span>
                    {cat.ageFiltered && (
                      <span className="rounded-md bg-violet-500/15 px-2 py-0.5 text-[10px] font-medium text-violet-300">
                        Умный фильтр по дате
                      </span>
                    )}
                    {locked && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          api.restartAsAdmin();
                        }}
                        className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-300 hover:bg-amber-500/25"
                      >
                        <ShieldAlert className="h-3 w-3" /> Запросить права администратора
                      </button>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-zinc-400">
                    {cat.description}
                  </p>
                </div>
              </div>

              <div className="shrink-0 text-right">
                <div className="text-sm font-bold text-white">
                  {formatBytes(cat.sizeBytes)}
                </div>
                <div className="text-[11px] text-zinc-500">
                  {cat.fileCount} файлов
                </div>
              </div>
            </label>
          );
        })}
      </div>

      {/* Action bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#0D0C14] p-4">
        <div>
          <div className="text-xs text-zinc-400">Будет освобождено примерно</div>
          <div className="text-lg font-bold text-white">
            {formatBytes(totalSelectedBytes)}
          </div>
        </div>

        <button
          onClick={handleClean}
          disabled={cleaning || scanning || totalSelectedBytes === 0}
          className="flex items-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-rose-600 px-5 py-2.5 text-xs font-semibold text-white shadow-lg shadow-violet-950/40 transition hover:brightness-110 disabled:opacity-45"
        >
          <Trash2 className="h-4 w-4" />
          {cleaning ? 'Очистка...' : 'Очистить в 1 клик'}
        </button>
      </div>

      {/* Detailed cleanup report */}
      {result && (
        <div className="rounded-2xl border border-emerald-500/30 bg-emerald-950/20 p-4">
          <div className="flex items-center gap-2 text-sm font-bold text-emerald-300">
            <CheckCircle2 className="h-4 w-4" />
            Готово! Освобождено {formatBytes(result.totalFreedBytes)} (удалено{' '}
            {result.totalDeletedFiles} файлов)
          </div>
          <div className="mt-3 space-y-1.5">
            {result.items.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between text-xs text-zinc-300"
              >
                <span className="flex items-center gap-1.5">
                  <Sparkles className="h-3 w-3 text-emerald-400" />
                  {item.title}
                </span>
                <span className="font-medium text-emerald-200">
                  {formatBytes(item.freedBytes)} ({item.deletedFiles} файлов
                  {item.skippedFiles > 0
                    ? `, пропущено ${item.skippedFiles} занятых/защищённых`
                    : ''}
                  )
                </span>
              </div>
            ))}
          </div>
          {!isAdmin && result.items.some((i) => i.skippedFiles > 0) && (
            <button
              onClick={() => api.restartAsAdmin()}
              className="mt-3 inline-flex items-center gap-1.5 rounded-xl border border-amber-500/35 bg-amber-500/15 px-3 py-1.5 text-[11px] font-medium text-amber-200 hover:bg-amber-500/25"
            >
              <ShieldAlert className="h-3.5 w-3.5" />
              Перезапустить от администратора для полной очистки
            </button>
          )}
        </div>
      )}
    </div>
  );
}
