import { HudWindow } from './windows/HudWindow';
import { MainShell } from './windows/MainShell';
import { OverlayWindow } from './windows/OverlayWindow';

function getWindowType(): 'main' | 'overlay' | 'hud' {
  if (typeof window === 'undefined') return 'main';
  const param = new URLSearchParams(window.location.search).get('window');
  if (param === 'overlay') return 'overlay';
  if (param === 'hud') return 'hud';
  return 'main';
}

export default function App() {
  const winType = getWindowType();
  if (winType === 'overlay') return <OverlayWindow />;
  if (winType === 'hud') return <HudWindow />;
  return <MainShell />;
}
