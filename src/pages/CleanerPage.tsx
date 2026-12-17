import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  FileText,
  FolderOpen,
  HardDrive,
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
  DiskAnalysisResult,
  DiskItem,
  formatBytes,
} from '../lib/api';

interface CleanerPageProps {
  settings: AppSettings;
  disks: DiskItem[];
  onSaveSettings: (next: AppSettings) => Promise<void>;
}

const AGE_PRESETS = [
  { days: 30, label: '1 месяц' },
  { days: 60, label: '2 месяца' },
  { days: 90, label: '3 месяца' },
];

export function CleanerPage({
  settings,
  disks,
  onSaveSettings,
}: CleanerPageProps) {
  const [subTab, setSubTab] = useState<'clean' | 'disk'>('clean');
  const [categories, setCategories] = useState<CleanerCategory[]>([]);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [scanning, setScanning] = useState(true);
  const [cleaning, setCleaning] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [result, setResult] = useState<CleanerResult | null>(null);

  // Disk analyzer state
  const [selectedDrive, setSelectedDrive] = useState<string>('C:\\');
  const [analyzingDisk, setAnalyzingDisk] = useState(false);
  const [diskResult, setDiskResult] = useState<DiskAnalysisResult | null>(null);
  const [diskError, setDiskError] = useState<string | null>(null);
  const scanReqRef = useRef(0);
  const diskReqRef = useRef(0);

  const availableDrives = useMemo(() => {
    if (disks.length > 0) return disks.map((d) => d.mountPoint);
    return ['C:\\'];
  }, [disks]);

  const scan = useCallback(async (days: number) => {
    const reqId = ++scanReqRef.current;
    setScanning(true);
    setResult(null);
    try {
      const [cats, admin] = await Promise.all([
        api.scanCleaner(days),
        api.isElevated(),
      ]);
      if (reqId !== scanReqRef.current) return;
      setCategories(cats);
      setIsAdmin(admin);
      const nextSel: Record<string, boolean> = {};
      for (const c of cats) {
        nextSel[c.id] = c.recommended && (!c.requiresAdmin || admin);
      }
      setSelected(nextSel);
    } finally {
      if (reqId === scanReqRef.current) {
        setScanning(false);
      }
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

  const handleAnalyzeDisk = async (drive = selectedDrive) => {
    const reqId = ++diskReqRef.current;
    setAnalyzingDisk(true);
    setDiskError(null);
    try {
      const res = await api.analyzeDiskUsage(drive);
      if (reqId !== diskReqRef.current) return;
      setDiskResult(res);
    } catch (e) {
      if (reqId !== diskReqRef.current) return;
      setDiskError(String(e));
    } finally {
      if (reqId === diskReqRef.current) {
        setAnalyzingDisk(false);
      }
    }
  };

  return (
    <div className="flex h-full flex-col gap-5 overflow-y-auto pr-1">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-white">
            Очистка и анализ диска
          </h2>
          <p className="mt-0.5 text-xs text-zinc-400">
            Удаление временного мусора и поиск самых тяжёлых папок и файлов
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-[#0D0C14] p-1 text-xs">
          <button
            onClick={() => setSubTab('clean')}
            className={`rounded-lg px-3.5 py-1.5 font-semibold transition ${
              subTab === 'clean'
                ? 'bg-violet-600 text-white'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Умная очистка
          </button>
          <button
            onClick={() => {
              setSubTab('disk');
              if (!diskResult && !analyzingDisk) {
                handleAnalyzeDisk(selectedDrive);
              }
            }}
            className={`rounded-lg px-3.5 py-1.5 font-semibold transition ${
              subTab === 'disk'
                ? 'bg-violet-600 text-white'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Что съело диск?
          </button>
        </div>
      </div>

      {subTab === 'clean' ? (
        <>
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

            <div className="flex items-center gap-2">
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

              <button
                onClick={() => scan(settings.nvidiaCleanupDays)}
                disabled={scanning || cleaning}
                className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#12101B] px-3 py-2 text-xs font-medium text-zinc-200 hover:border-violet-500/40 disabled:opacity-50"
                title="Пересканировать"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 text-violet-400 ${
                    scanning ? 'animate-spin' : ''
                  }`}
                />
              </button>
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
                            <ShieldAlert className="h-3 w-3" /> Запросить права
                            администратора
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
              <div className="text-xs text-zinc-400">
                Будет освобождено примерно
              </div>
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
                Готово! Освобождено {formatBytes(result.totalFreedBytes)}{' '}
                (удалено {result.totalDeletedFiles} файлов)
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
                      {formatBytes(item.freedBytes)} ({item.deletedFiles}{' '}
                      файлов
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
        </>
      ) : (
        /* Disk Space Analyzer */
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/8 bg-[#0D0C14] p-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-zinc-300">
                <HardDrive className="h-4 w-4 text-violet-400" /> Выберите
                диск:
              </span>
              {availableDrives.map((drive) => (
                <button
                  key={drive}
                  onClick={() => {
                    setSelectedDrive(drive);
                    handleAnalyzeDisk(drive);
                  }}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    selectedDrive === drive
                      ? 'bg-violet-600 text-white'
                      : 'border border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10'
                  }`}
                >
                  {drive.replace('\\', '')}
                </button>
              ))}
            </div>

            <button
              onClick={() => handleAnalyzeDisk(selectedDrive)}
              disabled={analyzingDisk}
              className="flex items-center gap-2 rounded-xl bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-500 disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${analyzingDisk ? 'animate-spin' : ''}`}
              />
              {analyzingDisk ? 'Сканирование...' : 'Анализировать'}
            </button>
          </div>

          {diskError && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-950/30 p-3 text-xs text-rose-200">
              {diskError}
            </div>
          )}

          {analyzingDisk && (
            <div className="rounded-2xl border border-white/8 bg-[#0D0C14] p-8 text-center text-xs text-zinc-400">
              Идёт анализ папок на диске {selectedDrive.replace('\\', '')} —
              обычно это занимает 5–15 секунд...
            </div>
          )}

          {diskResult && !analyzingDisk && (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {/* Top heavy folders */}
              <div className="rounded-2xl border border-white/8 bg-[#0D0C14] p-4">
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="text-sm font-bold text-white">
                    Самые тяжёлые папки
                  </h3>
                  <span className="text-[11px] text-zinc-500">
                    Всего: {formatBytes(diskResult.totalScannedBytes)}
                  </span>
                </div>
                <div className="space-y-2.5">
                  {diskResult.topFolders.map((f) => {
                    const maxBytes =
                      diskResult.topFolders[0]?.sizeBytes || 1;
                    const pct = Math.max(
                      4,
                      Math.round((f.sizeBytes / maxBytes) * 100),
                    );
                    return (
                      <div key={f.path} className="space-y-1">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="truncate font-medium text-zinc-200">
                            {f.name}
                          </span>
                          <div className="flex shrink-0 items-center gap-2">
                            <span className="font-bold text-white">
                              {formatBytes(f.sizeBytes)}
                            </span>
                            <button
                              onClick={() => api.revealInExplorer(f.path)}
                              className="rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
                              title="Открыть в проводнике"
                            >
                              <FolderOpen className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-violet-500 to-rose-500"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Largest files */}
              <div className="rounded-2xl border border-white/8 bg-[#0D0C14] p-4">
                <h3 className="mb-3 text-sm font-bold text-white">
                  Самые большие файлы
                </h3>
                {diskResult.largestFiles.length === 0 ? (
                  <p className="text-xs text-zinc-500">
                    Крупных файлов (от 100 МБ) не найдено.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {diskResult.largestFiles.map((file) => (
                      <div
                        key={file.path}
                        className="flex items-center justify-between gap-2 rounded-xl border border-white/6 bg-black/25 px-3 py-2"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                            <FileText className="h-3.5 w-3.5 shrink-0 text-violet-400" />
                            <span className="truncate">{file.name}</span>
                          </div>
                          <div className="truncate text-[10px] text-zinc-500">
                            {file.path}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <span className="text-xs font-bold text-white">
                            {formatBytes(file.sizeBytes)}
                          </span>
                          <button
                            onClick={() => api.revealInExplorer(file.path)}
                            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white"
                            title="Показать в проводнике"
                          >
                            <FolderOpen className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
