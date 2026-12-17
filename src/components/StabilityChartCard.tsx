import { useState } from 'react';
import { Activity, Bug, CheckCircle2, ShieldCheck, Sparkles } from 'lucide-react';

interface VersionPoint {
  version: string;
  label: string;
  fixes: number;
  stability: number;
  badge: string;
  highlights: string[];
}

const VERSION_HISTORY: VersionPoint[] = [
  {
    version: '1.0.0',
    label: 'v1.0.0',
    fixes: 4,
    stability: 74,
    badge: 'Релиз ядра',
    highlights: [
      'Запуск RoyPC: Центр приложений, боковая шторка, Mini-HUD и 3D-заставка',
      'Базовая защита системных процессов и автообновление через GitHub Releases',
    ],
  },
  {
    version: '1.1.0',
    label: 'v1.1.0',
    fixes: 11,
    stability: 82,
    badge: 'Сетевой апдейт',
    highlights: [
      'Улучшено определение установленных программ и обновлений без лишних ошибок',
      'Добавлены VPN-подсказки и расширен каталог приложений',
    ],
  },
  {
    version: '1.2.1',
    label: 'v1.2.1',
    fixes: 19,
    stability: 89,
    badge: 'Единый лаунчер',
    highlights: [
      'Вкладка «Мои игры» в стиле Steam с единой карточкой Minecraft и Roblox',
      'Исправлены зависания при нажатии на карточки и обрывы загрузки Steam-профиля',
    ],
  },
  {
    version: '1.3.1',
    label: 'v1.3.1',
    fixes: 13,
    stability: 92,
    badge: 'Игровые утилиты',
    highlights: [
      'Игровые заметки, счётчик часов вне Steam, таймер выключения и анализ диска',
      'Оптимизирован режим без рамок (Ctrl+Alt+F) и снижена нагрузка в фоне',
    ],
  },
  {
    version: '1.3.2',
    label: 'v1.3.2',
    fixes: 114,
    stability: 99,
    badge: 'Мега-патч (6 волн)',
    highlights: [
      'Исправлено 110+ багов по итогам 6 волн глубокого аудита ядра, UI и лаунчера',
      'Атомарная запись настроек/заметок/библиотеки, защита от битых загрузок и мгновенный отклик',
      'Стабильный Mini-HUD поверх игр, точный учёт времени в Epic/Minecraft и безопасный таймер ПК',
    ],
  },
];

export function StabilityChartCard() {
  const [selectedIdx, setSelectedIdx] = useState<number>(VERSION_HISTORY.length - 1);
  const current = VERSION_HISTORY[selectedIdx];
  const totalFixes = VERSION_HISTORY.reduce((acc, v) => acc + v.fixes, 0);

  // SVG coordinate space
  const width = 640;
  const height = 200;
  const padL = 42;
  const padR = 26;
  const padT = 22;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const maxFixes = 125;

  const points = VERSION_HISTORY.map((item, idx) => {
    const x = padL + (idx / (VERSION_HISTORY.length - 1)) * plotW;
    const y = padT + plotH - (item.fixes / maxFixes) * plotH;
    return { x, y, ...item };
  });

  const linePath = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ');
  const areaPath = `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${points[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`;

  return (
    <section className="rounded-2xl border border-violet-500/25 bg-[#0f0f17]/95 p-5 shadow-[0_0_30px_rgba(139,92,246,0.08)]">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-violet-500/15 text-violet-300">
              <Activity className="h-4 w-4" />
            </span>
            <h3 className="text-base font-bold text-white">
              Статистика стабильности и исправлений RoyPC
            </h3>
          </div>
          <p className="mt-1 text-xs text-zinc-400">
            Прогресс по версиям: от первого релиза до масштабного обновления v1.3.2
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-300">
            <ShieldCheck className="h-3.5 w-3.5" />
            Стабильность: {current.stability}%
          </div>
          <div className="flex items-center gap-1.5 rounded-xl border border-violet-500/30 bg-violet-500/15 px-3 py-1.5 text-xs font-semibold text-violet-200">
            <Bug className="h-3.5 w-3.5" />
            Всего фиксов: {totalFixes}
          </div>
        </div>
      </div>

      {/* Interactive Version Selector Pills */}
      <div className="mb-3 flex flex-wrap gap-1.5">
        {VERSION_HISTORY.map((item, idx) => {
          const active = idx === selectedIdx;
          return (
            <button
              key={item.version}
              type="button"
              onClick={() => setSelectedIdx(idx)}
              className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${
                active
                  ? 'border-violet-400/70 bg-violet-600/25 text-white shadow-[0_0_12px_rgba(139,92,246,0.28)]'
                  : 'border-white/10 bg-white/[0.03] text-zinc-400 hover:border-white/20 hover:text-zinc-200'
              }`}
            >
              <span>{item.label}</span>
              <span
                className={`rounded px-1.5 py-0.5 text-[10px] ${
                  active ? 'bg-violet-500/40 text-violet-100' : 'bg-white/5 text-zinc-500'
                }`}
              >
                +{item.fixes}
              </span>
            </button>
          );
        })}
      </div>

      {/* SVG Chart */}
      <div className="relative overflow-hidden rounded-xl border border-white/10 bg-[#09090f] p-2">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-48 w-full select-none"
          role="img"
          aria-label="График исправлений по версиям RoyPC"
        >
          <defs>
            <linearGradient id="roypcAreaGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#8b5cf6" stopOpacity="0.45" />
              <stop offset="100%" stopColor="#8b5cf6" stopOpacity="0.02" />
            </linearGradient>
            <linearGradient id="roypcLineGrad" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#6366f1" />
              <stop offset="65%" stopColor="#a855f7" />
              <stop offset="100%" stopColor="#c084fc" />
            </linearGradient>
          </defs>

          {/* Horizontal Grid Lines */}
          {[0, 30, 60, 90, 120].map((val) => {
            const y = padT + plotH - (val / maxFixes) * plotH;
            return (
              <g key={val}>
                <line
                  x1={padL}
                  y1={y}
                  x2={width - padR}
                  y2={y}
                  stroke="rgba(255,255,255,0.06)"
                  strokeDasharray="4 4"
                />
                <text
                  x={padL - 8}
                  y={y + 3}
                  textAnchor="end"
                  className="fill-zinc-500 text-[10px] font-mono"
                >
                  {val}
                </text>
              </g>
            );
          })}

          {/* Area & Line */}
          <path d={areaPath} fill="url(#roypcAreaGrad)" />
          <path
            d={linePath}
            fill="none"
            stroke="url(#roypcLineGrad)"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {/* Data Points */}
          {points.map((p, idx) => {
            const isSelected = idx === selectedIdx;
            return (
              <g
                key={p.version}
                className="cursor-pointer"
                onClick={() => setSelectedIdx(idx)}
              >
                {isSelected && (
                  <line
                    x1={p.x}
                    y1={padT}
                    x2={p.x}
                    y2={padT + plotH}
                    stroke="rgba(168,85,247,0.35)"
                    strokeWidth="1.5"
                    strokeDasharray="3 3"
                  />
                )}
                <circle
                  cx={p.x}
                  cy={p.y}
                  r={isSelected ? 11 : 6}
                  fill={isSelected ? 'rgba(139,92,246,0.22)' : 'transparent'}
                />
                <circle
                  cx={p.x}
                  cy={p.y}
                  r={isSelected ? 5.5 : 4}
                  fill={isSelected ? '#c084fc' : '#8b5cf6'}
                  stroke="#09090f"
                  strokeWidth="2"
                />
                <text
                  x={p.x}
                  y={p.y - 11}
                  textAnchor="middle"
                  className={`text-[11px] font-bold font-mono ${
                    isSelected ? 'fill-violet-200' : 'fill-zinc-400'
                  }`}
                >
                  {p.fixes}
                </text>
                <text
                  x={p.x}
                  y={height - 10}
                  textAnchor="middle"
                  className={`text-[11px] font-semibold ${
                    isSelected ? 'fill-white' : 'fill-zinc-500'
                  }`}
                >
                  {p.label}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Selected Version Details */}
      <div className="mt-3 rounded-xl border border-white/10 bg-white/[0.02] p-3.5">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-sm font-bold text-white">{current.label}</span>
            <span className="inline-flex items-center gap-1 rounded-full border border-violet-500/30 bg-violet-500/15 px-2 py-0.5 text-[11px] font-medium text-violet-200">
              <Sparkles className="h-3 w-3" />
              {current.badge}
            </span>
          </div>
          <span className="text-xs font-medium text-zinc-400">
            Исправлено недочётов: <strong className="text-violet-300">{current.fixes}</strong>
          </span>
        </div>
        <ul className="space-y-1.5">
          {current.highlights.map((h) => (
            <li key={h} className="flex items-start gap-2 text-xs text-zinc-300">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
              <span>{h}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
