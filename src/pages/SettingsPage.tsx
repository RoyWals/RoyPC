import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Download,
  Keyboard,
  Monitor,
  PanelLeft,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import {
  api,
  AppSettings,
  AppUpdateInfo,
  formatHotkeyDisplay,
} from '../lib/api';
import { StabilityChartCard } from '../components/StabilityChartCard';

interface SettingsPageProps {
  appVersion: string;
  settings: AppSettings;
  onSaveSettings: (next: AppSettings) => Promise<void>;
  onReplayIntro: () => void;
  updateInfo: AppUpdateInfo | null;
  onCheckUpdate: () => Promise<void>;
  onInstallUpdate: () => Promise<void>;
}

type HotkeyField =
  | 'hotkeyMain'
  | 'hotkeyOverlay'
  | 'hotkeyHud'
  | 'hotkeyBorderless';

function HotkeyRecorder({
  label,
  value,
  recording,
  onStartRecord,
  onCancel,
}: {
  label: string;
  value: string;
  recording: boolean;
  onStartRecord: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-white/8 bg-black/25 px-3.5 py-2.5">
      <span className="text-xs font-medium text-zinc-200">{label}</span>
      <div className="flex items-center gap-2">
        <button
          onClick={recording ? onCancel : onStartRecord}
          className={`min-w-[160px] rounded-lg border px-3 py-1.5 text-center font-mono text-xs transition ${
            recording
              ? 'border-rose-500 bg-rose-500/20 text-rose-200 animate-pulse'
              : 'border-violet-500/35 bg-violet-600/15 text-violet-200 hover:bg-violet-600/25'
          }`}
        >
          {recording
            ? 'Нажмите клавиши...'
            : formatHotkeyDisplay(value)}
        </button>
      </div>
    </div>
  );
}

export function SettingsPage({
  appVersion,
  settings,
  onSaveSettings,
  onReplayIntro,
  updateInfo,
  onCheckUpdate,
  onInstallUpdate,
}: SettingsPageProps) {
  const [recordingField, setRecordingField] = useState<HotkeyField | null>(
    null,
  );
  const [hotkeyError, setHotkeyError] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [draftOpacity, setDraftOpacity] = useState(settings.hudOpacity);
  const [draftGpuTemp, setDraftGpuTemp] = useState(settings.alertGpuTempC);
  const [draftDiskGb, setDraftDiskGb] = useState(settings.alertLowDiskGb);
  const sliderTimerRef = useRef<number | null>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const pendingPatchRef = useRef<Partial<AppSettings>>({});
  const savingHotkeyRef = useRef(false);

  useEffect(() => {
    setDraftOpacity(settings.hudOpacity);
    setDraftGpuTemp(settings.alertGpuTempC);
    setDraftDiskGb(settings.alertLowDiskGb);
  }, [settings.hudOpacity, settings.alertGpuTempC, settings.alertLowDiskGb]);

  useEffect(() => {
    return () => {
      if (sliderTimerRef.current) window.clearTimeout(sliderTimerRef.current);
    };
  }, []);

  const scheduleSliderSave = (patch: Partial<AppSettings>) => {
    pendingPatchRef.current = { ...pendingPatchRef.current, ...patch };
    if (sliderTimerRef.current) window.clearTimeout(sliderTimerRef.current);
    sliderTimerRef.current = window.setTimeout(() => {
      const merged = pendingPatchRef.current;
      pendingPatchRef.current = {};
      onSaveSettings({ ...settingsRef.current, ...merged }).catch(() => {});
    }, 240);
  };

  useEffect(() => {
    api.isElevated().then(setIsAdmin).catch(() => {});
  }, []);

  useEffect(() => {
    if (!recordingField) return;

    api.setHotkeysPaused(true).catch(() => {});

    const mapCodeToKey = (e: KeyboardEvent): string | null => {
      const c = e.code;
      if (c.startsWith('Key')) return c.slice(3);
      if (c.startsWith('Digit')) return c.slice(5);
      if (/^F([1-9]|1[0-2])$/.test(c)) return c;
      if (c.startsWith('Numpad') && /^Numpad\d$/.test(c)) return c;
      const codeMap: Record<string, string> = {
        Space: 'Space',
        Backquote: '`',
        Minus: '-',
        Equal: '=',
        BracketLeft: '[',
        BracketRight: ']',
        Backslash: '\\',
        Semicolon: ';',
        Quote: "'",
        Comma: ',',
        Period: '.',
        Slash: '/',
        Tab: 'Tab',
        Enter: 'Enter',
        Backspace: 'Backspace',
        Insert: 'Insert',
        Delete: 'Delete',
        Home: 'Home',
        End: 'End',
        PageUp: 'PageUp',
        PageDown: 'PageDown',
        ArrowUp: 'Up',
        ArrowDown: 'Down',
        ArrowLeft: 'Left',
        ArrowRight: 'Right',
      };
      if (codeMap[c]) return codeMap[c];
      if (e.key.length === 1 && /^[a-z0-9`\-=[\]\\;',./]$/i.test(e.key)) {
        return e.key.toUpperCase();
      }
      return null;
    };

    const onKeyDown = async (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();

      if (e.key === 'Escape') {
        setRecordingField(null);
        return;
      }

      const ignored = ['Control', 'Shift', 'Alt', 'Meta'];
      if (ignored.includes(e.key)) return;

      const mods: string[] = [];
      if (e.ctrlKey) mods.push('CommandOrControl');
      if (e.altKey) mods.push('Alt');
      if (e.shiftKey) mods.push('Shift');

      if (mods.length === 0) {
        setHotkeyError('Используйте сочетание с Ctrl, Alt или Shift.');
        return;
      }

      const keyName = mapCodeToKey(e);
      if (!keyName) {
        setHotkeyError('Эта клавиша не поддерживается — выберите букву, цифру или F1–F12.');
        return;
      }

      const combo = [...mods, keyName].join('+');
      savingHotkeyRef.current = true;
      setRecordingField(null);
      setHotkeyError(null);
      try {
        await onSaveSettings({ ...settingsRef.current, [recordingField]: combo });
      } catch (err) {
        setHotkeyError(String(err));
        api.setHotkeysPaused(false).catch(() => {});
      } finally {
        savingHotkeyRef.current = false;
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      if (!savingHotkeyRef.current) {
        api.setHotkeysPaused(false).catch(() => {});
      }
    };
  }, [recordingField, onSaveSettings]);

  const handleCheck = async () => {
    setCheckingUpdate(true);
    try {
      await onCheckUpdate();
    } finally {
      setCheckingUpdate(false);
    }
  };

  return (
    <div className="flex h-full flex-col gap-5 overflow-y-auto pr-1">
      <div>
        <h2 className="text-xl font-bold tracking-tight text-white">
          Настройки RoyPC
        </h2>
        <p className="mt-0.5 text-xs text-zinc-400">
          Горячие клавиши, боковая шторка, Mini-HUD, заставка и обновления
        </p>
      </div>

      {/* Hotkeys */}
      <div className="rounded-2xl border border-white/8 bg-[#0D0C14] p-5">
        <div className="mb-3 flex items-center gap-2">
          <Keyboard className="h-4 w-4 text-violet-400" />
          <h3 className="text-sm font-bold text-white">Горячие клавиши</h3>
        </div>
        <div className="space-y-2.5">
          <HotkeyRecorder
            label="Открыть / свернуть RoyPC"
            value={settings.hotkeyMain}
            recording={recordingField === 'hotkeyMain'}
            onStartRecord={() => setRecordingField('hotkeyMain')}
            onCancel={() => setRecordingField(null)}
          />
          <HotkeyRecorder
            label="Выдвинуть боковую шторку поверх игры"
            value={settings.hotkeyOverlay}
            recording={recordingField === 'hotkeyOverlay'}
            onStartRecord={() => setRecordingField('hotkeyOverlay')}
            onCancel={() => setRecordingField(null)}
          />
          <HotkeyRecorder
            label="Включить / выключить Mini-HUD"
            value={settings.hotkeyHud}
            recording={recordingField === 'hotkeyHud'}
            onStartRecord={() => setRecordingField('hotkeyHud')}
            onCancel={() => setRecordingField(null)}
          />
          <HotkeyRecorder
            label="Полный экран без рамок (вместо F11)"
            value={settings.hotkeyBorderless}
            recording={recordingField === 'hotkeyBorderless'}
            onStartRecord={() => setRecordingField('hotkeyBorderless')}
            onCancel={() => setRecordingField(null)}
          />
        </div>
        {hotkeyError && (
          <p className="mt-2 text-xs text-rose-400">{hotkeyError}</p>
        )}
      </div>

      {/* Overlay & Mini-HUD */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-white/8 bg-[#0D0C14] p-5">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <PanelLeft className="h-4 w-4 text-violet-400" />
              <h3 className="text-sm font-bold text-white">Боковая шторка</h3>
            </div>
            <button
              onClick={() => api.toggleOverlayWindow()}
              className="rounded-lg border border-violet-500/35 bg-violet-600/20 px-2.5 py-1 text-[11px] font-medium text-violet-200 hover:bg-violet-600/30"
            >
              Проверить
            </button>
          </div>

          <div className="flex items-center justify-between text-xs">
            <span className="text-zinc-300">Сторона выезда</span>
            <div className="flex gap-1 rounded-lg border border-white/10 bg-black/30 p-1">
              <button
                onClick={() =>
                  onSaveSettings({ ...settings, overlaySide: 'left' })
                }
                className={`rounded-md px-3 py-1 transition ${
                  settings.overlaySide === 'left'
                    ? 'bg-violet-600 text-white'
                    : 'text-zinc-400'
                }`}
              >
                Слева
              </button>
              <button
                onClick={() =>
                  onSaveSettings({ ...settings, overlaySide: 'right' })
                }
                className={`rounded-md px-3 py-1 transition ${
                  settings.overlaySide === 'right'
                    ? 'bg-violet-600 text-white'
                    : 'text-zinc-400'
                }`}
              >
                Справа
              </button>
            </div>
          </div>

          <p className="mt-3 text-[11px] leading-relaxed text-zinc-500">
            Для отображения поверх игры используйте режим «Оконный без рамки» в настройках игры — это полностью безопасно для любых античитов.
          </p>
        </div>

        <div className="rounded-2xl border border-white/8 bg-[#0D0C14] p-5">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Monitor className="h-4 w-4 text-rose-400" />
              <h3 className="text-sm font-bold text-white">Mini-HUD</h3>
            </div>
            <button
              onClick={() => api.toggleHudWindow()}
              className="rounded-lg border border-violet-500/35 bg-violet-600/20 px-2.5 py-1 text-[11px] font-medium text-violet-200 hover:bg-violet-600/30"
            >
              Показать / скрыть
            </button>
          </div>

          <div className="space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-zinc-300">Угол экрана</span>
              <select
                value={settings.hudCorner}
                onChange={(e) =>
                  onSaveSettings({
                    ...settings,
                    hudCorner: e.target.value as AppSettings['hudCorner'],
                  })
                }
                className="rounded-lg border border-white/10 bg-[#08070C] px-2.5 py-1.5 text-xs text-white outline-none"
              >
                <option value="top-left">Верхний левый</option>
                <option value="top-right">Верхний правый</option>
                <option value="bottom-left">Нижний левый</option>
                <option value="bottom-right">Нижний правый</option>
              </select>
            </div>

            <div className="flex items-center justify-between gap-4">
              <span className="text-zinc-300">
                Прозрачность ({draftOpacity}%)
              </span>
              <input
                type="range"
                min={35}
                max={100}
                value={draftOpacity}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setDraftOpacity(val);
                  scheduleSliderSave({ hudOpacity: val });
                }}
                className="roy-slider w-36"
              />
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              {(
                [
                  ['hudShowCpu', 'CPU'],
                  ['hudShowGpu', 'GPU'],
                  ['hudShowTemp', '°C'],
                  ['hudShowRam', 'ОЗУ'],
                  ['hudShowNet', 'Сеть'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  onClick={() =>
                    onSaveSettings({ ...settings, [key]: !settings[key] })
                  }
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                    settings[key]
                      ? 'bg-violet-600/30 text-violet-200 border border-violet-500/40'
                      : 'bg-white/5 text-zinc-500 border border-white/8'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* General & Intro */}
      <div className="rounded-2xl border border-white/8 bg-[#0D0C14] p-5">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-bold text-white">Запуск и заставка</h3>
          <button
            onClick={onReplayIntro}
            className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-white/10"
          >
            <Play className="h-3.5 w-3.5 text-violet-400" /> Посмотреть заставку
          </button>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {(
            [
              ['showIntroOnStart', 'Показывать заставку при старте'],
              ['introSoundEnabled', 'Звук в заставке'],
              ['startWithWindows', 'Запускать RoyPC вместе с Windows'],
              ['startMinimizedOnAutostart', 'При автозапуске сворачивать в трей'],
              ['minimizeToTray', 'Сворачивать в трей при закрытии'],
            ] as const
          ).map(([key, label]) => (
            <label
              key={key}
              className="flex cursor-pointer items-center justify-between rounded-xl border border-white/6 bg-black/25 px-3.5 py-2.5 text-xs text-zinc-200"
            >
              <span>{label}</span>
              <input
                type="checkbox"
                checked={settings[key]}
                onChange={(e) =>
                  onSaveSettings({ ...settings, [key]: e.target.checked })
                }
                className="h-4 w-4 accent-violet-500"
              />
            </label>
          ))}
        </div>
      </div>

      {/* Health Alerts */}
      <div className="rounded-2xl border border-white/8 bg-[#0D0C14] p-5">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-400" />
            <h3 className="text-sm font-bold text-white">
              Предупреждения о здоровье ПК
            </h3>
          </div>
          <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-300">
            <input
              type="checkbox"
              checked={settings.healthAlertsEnabled}
              onChange={(e) =>
                onSaveSettings({
                  ...settings,
                  healthAlertsEnabled: e.target.checked,
                })
              }
              className="h-4 w-4 accent-violet-500"
            />
            Включены
          </label>
        </div>

        <div className="grid grid-cols-1 gap-4 text-xs sm:grid-cols-2">
          <div className="flex items-center justify-between gap-3 rounded-xl border border-white/6 bg-black/25 px-3.5 py-2.5">
            <span className="text-zinc-300">
              Перегрев GPU ({draftGpuTemp}°C)
            </span>
            <input
              type="range"
              min={70}
              max={95}
              value={draftGpuTemp}
              onChange={(e) => {
                const val = Number(e.target.value);
                setDraftGpuTemp(val);
                scheduleSliderSave({ alertGpuTempC: val });
              }}
              className="roy-slider w-32"
            />
          </div>

          <div className="flex items-center justify-between gap-3 rounded-xl border border-white/6 bg-black/25 px-3.5 py-2.5">
            <span className="text-zinc-300">
              Мало места на C: ({draftDiskGb} ГБ)
            </span>
            <input
              type="range"
              min={5}
              max={50}
              value={draftDiskGb}
              onChange={(e) => {
                const val = Number(e.target.value);
                setDraftDiskGb(val);
                scheduleSliderSave({ alertLowDiskGb: val });
              }}
              className="roy-slider w-32"
            />
          </div>
        </div>
      </div>

      {/* Stability & Bugfix History Chart */}
      <StabilityChartCard />

      {/* Updates & Admin */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-violet-500/25 bg-[#100E19] p-5">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-sm font-bold text-white">
              RoyPC v{appVersion}
            </span>
            {updateInfo?.hasUpdate ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-violet-600 to-rose-600 px-2.5 py-0.5 text-[11px] font-semibold text-white">
                <Sparkles className="h-3 w-3" /> Доступна v
                {updateInfo.latestVersion}
              </span>
            ) : (
              <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] text-emerald-300">
                Актуальная версия
              </span>
            )}
          </div>
          <p className="mt-0.5 text-xs text-zinc-400">
            RoyWals Studios · Обновления загружаются напрямую с GitHub
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {!isAdmin && (
            <button
              onClick={() => api.restartAsAdmin()}
              className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3.5 py-2 text-xs font-medium text-zinc-200 hover:bg-white/10"
            >
              <ShieldCheck className="h-3.5 w-3.5 text-amber-400" />
              Запустить от администратора
            </button>
          )}

          <button
            onClick={handleCheck}
            disabled={checkingUpdate}
            className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3.5 py-2 text-xs font-medium text-zinc-200 hover:bg-white/10 disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${checkingUpdate ? 'animate-spin' : ''}`}
            />
            Проверить обновления
          </button>

          {updateInfo?.hasUpdate && (
            <button
              onClick={onInstallUpdate}
              className="animate-update-glow flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-violet-600 to-rose-600 px-4 py-2 text-xs font-semibold text-white hover:brightness-110"
            >
              <Download className="h-3.5 w-3.5" />
              Обновить в 1 клик
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
