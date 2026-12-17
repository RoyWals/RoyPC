import { useCallback, useEffect, useRef } from 'react';
import { IntroViewport } from './IntroViewport';
import { soundEngine } from '../core/soundEngine';

interface IntroSplashProps {
  soundEnabled: boolean;
  onFinish: () => void;
}

export function IntroSplash({ soundEnabled, onFinish }: IntroSplashProps) {
  const finishedRef = useRef(false);

  const finishOnce = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    soundEngine.stopAll();
    onFinish();
  }, [onFinish]);

  useEffect(() => {
    soundEngine.stopAll();
    soundEngine.setEnabled(soundEnabled);
    if (soundEnabled) {
      soundEngine.unlock();
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.code === 'Space' || e.key === 'Enter') {
        finishOnce();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      soundEngine.stopAll();
    };
  }, [soundEnabled, finishOnce]);

  return (
    <div
      className="fixed inset-0 z-50 cursor-pointer"
      onClick={finishOnce}
      title="Нажмите, чтобы пропустить заставку"
    >
      <IntroViewport
        variant="clean-split"
        finish="obsidian"
        isPlaying={true}
        loopPlayback={false}
        inspectMode={false}
        splitAmount={0.5}
        showGameBackdrop={true}
        studioName="ROYWALS"
        studioSubtitle="ROYPC"
        transparentBackdrop={true}
        seekRequest={null}
        onTelemetry={() => {}}
        onPlaybackEnded={finishOnce}
      />

      <div className="pointer-events-none fixed bottom-5 right-6 z-[6] rounded-full border border-white/10 bg-[#0B0A11]/80 px-3.5 py-1.5 text-[11px] text-zinc-400 backdrop-blur-md">
        Нажмите Esc или кликните, чтобы пропустить
      </div>
    </div>
  );
}
