import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Check,
  Copy,
  Cpu,
  HardDrive,
  MemoryStick,
  Network,
  Search,
  ShieldAlert,
  Thermometer,
  XCircle,
} from 'lucide-react';
import {
  api,
  formatSpeed,
  SystemSpecs,
  TelemetrySnapshot,
} from '../lib/api';

interface MonitorPageProps {
  telemetry: TelemetrySnapshot | null;
}

function Sparkline({
  values,
  color,
}: {
  values: number[];
  color: string;
}) {
  const points = useMemo(() => {
    const arr = values.length > 1 ? values : [0, 0];
    const max = 100;
    return arr
      .map((v, i) => {
        const x = (i / Math.max(1, arr.length - 1)) * 100;
        const y = 32 - (Math.min(max, Math.max(0, v)) / max) * 28;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  }, [values]);

  return (
    <svg viewBox="0 0 100 34" className="h-9 w-full overflow-visible">
      <polyline
        fill="none"
        stroke={color}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={points}
      />
    </svg>
  );
}

export function MonitorPage({ telemetry }: MonitorPageProps) {
  const [specs, setSpecs] = useState<SystemSpecs | null>(null);
  const [cpuHistory, setCpuHistory] = useState<number[]>([]);
  const [gpuHistory, setGpuHistory] = useState<number[]>([]);
  const [ramHistory, setRamHistory] = useState<number[]>([]);
  const [procSearch, setProcSearch] = useState('');
  const [copiedBuild, setCopiedBuild] = useState(false);
  const [killError, setKillError] = useState<string | null>(null);

  useEffect(() => {
    api.getSystemSpecs().then(setSpecs).catch(() => {});
  }, []);

  useEffect(() => {
    if (!telemetry) return;
    setCpuHistory((prev) => [...prev.slice(-24), telemetry.cpuPercent]);
    setGpuHistory((prev) => [
      ...prev.slice(-24),
      telemetry.gpuPercent ?? 0,
    ]);
    setRamHistory((prev) => [...prev.slice(-24), telemetry.ramPercent]);
  }, [telemetry]);

  const filteredProcs = useMemo(() => {
    const list = telemetry?.topProcesses ?? [];
    const q = procSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter((p) => p.name.toLowerCase().includes(q));
  }, [telemetry, procSearch]);

  const copyBuildSpec = async () => {
    if (!specs) return;
    const text = [
      `Сборка ПК (${specs.hostName}) — через RoyPC`,
      `Процессор: ${specs.cpuName} (${specs.cpuPhysicalCores} яд. / ${specs.cpuLogicalThreads} пот.)`,
      `Видеокарта: ${specs.gpuName}${specs.gpuVramGb ? ` (${specs.gpuVramGb} ГБ)` : ''}`,
      `Память: ${specs.ramTotalGb} ГБ ОЗУ`,
      `Система: ${specs.osName}`,
      `Диски: ${specs.disks.map((d) => `${d.mountPoint} ${d.totalGb} ГБ (свободно ${d.freeGb} ГБ)`).join(', ')}`,
    ].join('\n');
    await navigator.clipboard.writeText(text);
    setCopiedBuild(true);
    setTimeout(() => setCopiedBuild(false), 2000);
  };

  const handleKill = async (pid: number) => {
    setKillError(null);
    try {
      await api.killProcess(pid);
    } catch (e) {
      setKillError(String(e));
    }
  };

  return (
    <div className="flex h-full flex-col gap-5 overflow-y-auto pr-1">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-white">
            Мониторинг ПК
          </h2>
          <p className="mt-0.5 text-xs text-zinc-400">
            Нагрузка в реальном времени, характеристики сборки и управление процессами
          </p>
        </div>

        {specs && !specs.isAdmin && telemetry?.cpuTempC === undefined && (
          <button
            onClick={() => api.restartAsAdmin()}
            className="flex items-center gap-2 rounded-xl border border-violet-500/35 bg-violet-600/15 px-3.5 py-2 text-xs font-medium text-violet-200 transition hover:bg-violet-600/25"
          >
            <ShieldAlert className="h-3.5 w-3.5 text-violet-400" />
            Открыть с правами администратора (для датчиков CPU)
          </button>
        )}
      </div>

      {/* Live 4-card telemetry grid */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl border border-white/8 bg-[#0D0C14] p-4">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span className="flex items-center gap-1.5 font-medium text-zinc-200">
              <Cpu className="h-4 w-4 text-violet-400" /> Процессор
            </span>
            {telemetry?.cpuTempC !== undefined && (
              <span className="flex items-center gap-1 text-amber-300">
                <Thermometer className="h-3.5 w-3.5" />
                {telemetry.cpuTempC}°C
              </span>
            )}
          </div>
          <div className="mt-2 text-2xl font-bold text-white">
            {telemetry ? `${telemetry.cpuPercent.toFixed(0)}%` : '—'}
          </div>
          <Sparkline values={cpuHistory} color="#8b5cf6" />
        </div>

        <div className="rounded-2xl border border-white/8 bg-[#0D0C14] p-4">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span className="flex items-center gap-1.5 font-medium text-zinc-200">
              <Activity className="h-4 w-4 text-rose-400" /> Видеокарта
            </span>
            {telemetry?.gpuTempC !== undefined && (
              <span className="flex items-center gap-1 text-amber-300">
                <Thermometer className="h-3.5 w-3.5" />
                {telemetry.gpuTempC}°C
              </span>
            )}
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-white">
              {telemetry?.gpuPercent !== undefined
                ? `${telemetry.gpuPercent.toFixed(0)}%`
                : '—'}
            </span>
            {telemetry?.gpuVramUsedMb !== undefined &&
              telemetry?.gpuVramTotalMb !== undefined && (
                <span className="text-[11px] text-zinc-400">
                  {(telemetry.gpuVramUsedMb / 1024).toFixed(1)} /{' '}
                  {(telemetry.gpuVramTotalMb / 1024).toFixed(1)} ГБ
                </span>
              )}
          </div>
          <Sparkline values={gpuHistory} color="#e11d48" />
        </div>

        <div className="rounded-2xl border border-white/8 bg-[#0D0C14] p-4">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span className="flex items-center gap-1.5 font-medium text-zinc-200">
              <MemoryStick className="h-4 w-4 text-indigo-400" /> Оперативная память
            </span>
            <span className="text-[11px] text-zinc-400">
              {telemetry ? `${telemetry.ramPercent.toFixed(0)}%` : ''}
            </span>
          </div>
          <div className="mt-2 text-2xl font-bold text-white">
            {telemetry
              ? `${telemetry.ramUsedGb.toFixed(1)} / ${telemetry.ramTotalGb.toFixed(0)} ГБ`
              : '—'}
          </div>
          <Sparkline values={ramHistory} color="#6366f1" />
        </div>

        <div className="rounded-2xl border border-white/8 bg-[#0D0C14] p-4">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span className="flex items-center gap-1.5 font-medium text-zinc-200">
              <Network className="h-4 w-4 text-emerald-400" /> Сеть
            </span>
            <span className="text-[11px] text-zinc-500">Сейчас</span>
          </div>
          <div className="mt-2 space-y-1">
            <div className="flex items-center justify-between text-sm">
              <span className="text-zinc-400">Загрузка:</span>
              <span className="font-semibold text-white">
                {telemetry ? formatSpeed(telemetry.netDownKbps) : '—'}
              </span>
            </div>
            <div className="flex items-center justify-between text-sm">
              <span className="text-zinc-400">Отдача:</span>
              <span className="font-semibold text-zinc-200">
                {telemetry ? formatSpeed(telemetry.netUpKbps) : '—'}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* My Build card + Disks */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="rounded-2xl border border-violet-500/25 bg-gradient-to-br from-[#120F1D] to-[#0B0A11] p-4 lg:col-span-2">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-white">Моя сборка</h3>
              <p className="text-[11px] text-zinc-400">
                {specs?.hostName ?? 'Мой ПК'} · {specs?.osName ?? 'Windows'}
              </p>
            </div>
            <button
              onClick={copyBuildSpec}
              className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-violet-500/40 hover:bg-violet-600/20"
            >
              {copiedBuild ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" /> Скопировано
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 text-violet-400" /> Скопировать сборку
                </>
              )}
            </button>
          </div>

          <div className="mt-3.5 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <div className="rounded-xl border border-white/6 bg-black/25 p-3">
              <div className="text-[11px] text-zinc-500">Процессор</div>
              <div className="mt-0.5 truncate text-xs font-semibold text-white">
                {specs?.cpuName ?? 'Загрузка...'}
              </div>
              <div className="mt-0.5 text-[11px] text-zinc-400">
                {specs
                  ? `${specs.cpuPhysicalCores} ядер / ${specs.cpuLogicalThreads} потоков`
                  : ''}
              </div>
            </div>

            <div className="rounded-xl border border-white/6 bg-black/25 p-3">
              <div className="text-[11px] text-zinc-500">Видеокарта</div>
              <div className="mt-0.5 truncate text-xs font-semibold text-white">
                {specs?.gpuName ?? 'Загрузка...'}
              </div>
              <div className="mt-0.5 text-[11px] text-zinc-400">
                {specs?.gpuVramGb ? `${specs.gpuVramGb} ГБ видеопамяти` : 'Встроенная / стандартная'}
              </div>
            </div>

            <div className="rounded-xl border border-white/6 bg-black/25 p-3">
              <div className="text-[11px] text-zinc-500">Память</div>
              <div className="mt-0.5 text-xs font-semibold text-white">
                {specs ? `${specs.ramTotalGb} ГБ ОЗУ` : '—'}
              </div>
              <div className="mt-0.5 text-[11px] text-zinc-400">
                Время работы:{' '}
                {telemetry
                  ? `${Math.floor(telemetry.uptimeSeconds / 3600)} ч ${Math.floor((telemetry.uptimeSeconds % 3600) / 60)} мин`
                  : '—'}
              </div>
            </div>
          </div>
        </div>

        {/* Disks card */}
        <div className="rounded-2xl border border-white/8 bg-[#0D0C14] p-4">
          <h3 className="flex items-center gap-2 text-sm font-bold text-white">
            <HardDrive className="h-4 w-4 text-violet-400" /> Накопители
          </h3>
          <div className="mt-3 space-y-3">
            {(telemetry?.disks ?? specs?.disks ?? []).map((d) => (
              <div key={d.mountPoint}>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-zinc-200">
                    Диск {d.mountPoint.replace('\\', '')}
                  </span>
                  <span className="text-zinc-400">
                    Свободно {d.freeGb} из {d.totalGb} ГБ
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                  <div
                    className={`h-full rounded-full ${
                      d.usedPercent > 88 ? 'bg-rose-500' : 'bg-violet-500'
                    }`}
                    style={{ width: `${d.usedPercent}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Process manager */}
      <div className="flex flex-col rounded-2xl border border-white/8 bg-[#0D0C14] p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-bold text-white">
            Активные процессы (топ по нагрузке)
          </h3>
          <div className="relative w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
            <input
              type="text"
              value={procSearch}
              onChange={(e) => setProcSearch(e.target.value)}
              placeholder="Найти процесс..."
              className="w-full rounded-xl border border-white/10 bg-[#07060B] py-1.5 pl-8 pr-3 text-xs text-white placeholder-zinc-500 outline-none focus:border-violet-500/50"
            />
          </div>
        </div>

        {killError && (
          <div className="mb-2 rounded-xl border border-rose-500/30 bg-rose-950/30 px-3 py-2 text-xs text-rose-200">
            {killError}
          </div>
        )}

        <div className="max-h-64 overflow-y-auto">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-[#0D0C14] text-zinc-500">
              <tr className="border-b border-white/8">
                <th className="py-2 font-medium">Программа</th>
                <th className="py-2 font-medium">Процессор</th>
                <th className="py-2 font-medium">Память</th>
                <th className="py-2 text-right font-medium">Действие</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {filteredProcs.map((p) => (
                <tr key={p.pid} className="hover:bg-white/[0.03]">
                  <td className="py-2 font-medium text-zinc-200">{p.name}</td>
                  <td className="py-2 text-zinc-400">{p.cpuPercent.toFixed(1)}%</td>
                  <td className="py-2 text-zinc-400">{p.memoryMb.toFixed(0)} МБ</td>
                  <td className="py-2 text-right">
                    <button
                      onClick={() => handleKill(p.pid)}
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-rose-400 transition hover:bg-rose-500/15"
                    >
                      <XCircle className="h-3.5 w-3.5" /> Завершить
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
