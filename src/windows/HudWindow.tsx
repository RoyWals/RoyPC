import { useEffect, useState } from 'react';
import { api, AppSettings, formatSpeed, TelemetrySnapshot } from '../lib/api';

export function HudWindow() {
  const [telemetry, setTelemetry] = useState<TelemetrySnapshot | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);

  useEffect(() => {
    api.getSettings().then(setSettings).catch(() => {});
    const unlistenTel = api.onTelemetry((snap) => {
      setTelemetry(snap);
    });
    const unlistenCfg = api.onSettingsUpdated(setSettings);
    const unlistenVis = api.onHudVisibilityChanged((visible) => {
      if (visible) {
        api.getSettings().then(setSettings).catch(() => {});
      }
    });
    return () => {
      unlistenTel.then((u) => u());
      unlistenCfg.then((u) => u());
      unlistenVis.then((u) => u());
    };
  }, []);

  const opacity = (settings?.hudOpacity ?? 88) / 100;
  const alignRight = settings?.hudCorner.includes('right') ?? false;

  return (
    <div
      className={`flex h-screen w-screen items-center ${
        alignRight ? 'justify-end' : 'justify-start'
      } bg-transparent p-1 pointer-events-none`}
    >
      <div
        style={{ opacity }}
        className="flex items-center gap-3 rounded-xl border border-violet-500/40 bg-[#090810] px-3.5 py-1.5 text-[11px] font-medium text-zinc-100 shadow-lg shadow-black/70 backdrop-blur-md"
      >
        <span className="h-2 w-2 rounded-full bg-gradient-to-tr from-violet-500 to-rose-500" />

        {(settings?.hudShowCpu ?? true) && (
          <span>
            <span className="text-zinc-400">CPU </span>
            <span className="font-bold text-white">
              {telemetry ? `${telemetry.cpuPercent.toFixed(0)}%` : '—'}
            </span>
          </span>
        )}

        {(settings?.hudShowGpu ?? true) && (
          <span>
            <span className="text-zinc-400">GPU </span>
            <span className="font-bold text-white">
              {telemetry?.gpuPercent != null
                ? `${telemetry.gpuPercent.toFixed(0)}%`
                : '—'}
            </span>
          </span>
        )}

        {(settings?.hudShowTemp ?? true) &&
          telemetry?.gpuTempC != null && (
            <span className="font-bold text-amber-300">
              {telemetry.gpuTempC}°C
            </span>
          )}

        {(settings?.hudShowRam ?? true) && (
          <span>
            <span className="text-zinc-400">ОЗУ </span>
            <span className="font-bold text-white">
              {telemetry ? `${telemetry.ramUsedGb.toFixed(1)} ГБ` : '—'}
            </span>
          </span>
        )}

        {settings?.hudShowNet && telemetry && (
          <span className="text-emerald-300">
            ↓{formatSpeed(telemetry.netDownKbps)}
          </span>
        )}
      </div>
    </div>
  );
}
