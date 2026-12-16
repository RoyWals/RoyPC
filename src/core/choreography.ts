export type IntroVariantId = 'clean-split' | 'gate-swing' | 'depth-slide';
export type MaterialFinishId = 'ceramic' | 'obsidian' | 'chrome';

export interface VariantConfig {
  id: IntroVariantId;
  label: string;
  shortLabel: string;
  description: string;
  duration: number;
  revealEndTime: number;
  splitStartTime: number;
  robloxNote: string;
}

export const VARIANT_CONFIGS: Record<IntroVariantId, VariantConfig> = {
  'clean-split': {
    id: 'clean-split',
    label: 'Плавный разлом',
    shortLabel: 'Разлом',
    description:
      'Цельный логотип плавно проявляется из темноты, затем делится по центру между R — каждая половинка уводит свою часть W вбок, открывая игру.',
    duration: 3.4,
    revealEndTime: 1.05,
    splitStartTime: 2.15,
    robloxNote: '2 меша (LeftHalf, RightHalf) в ViewportFrame + плавные створки ScreenGui',
  },
  'gate-swing': {
    id: 'gate-swing',
    label: 'Распашные створки',
    shortLabel: 'Створки',
    description:
      'Логотип плавно выходит из полуоборота во фронт, затем левая и правая половины распахиваются в 3D как массивные двери в сцену игры.',
    duration: 3.5,
    revealEndTime: 1.15,
    splitStartTime: 2.25,
    robloxNote: '3D-поворот цельного знака + распахивание половинок по CFrame.Angles',
  },
  'depth-slide': {
    id: 'depth-slide',
    label: 'Киношный сдвиг',
    shortLabel: 'Сдвиг',
    description:
      'Строгое появление через скользящий студийный свет без лишних эффектов; при выходе половины плавно расходятся в стороны с лёгкой глубиной.',
    duration: 3.4,
    revealEndTime: 1.1,
    splitStartTime: 2.2,
    robloxNote: 'Световой блик + деликатный разлёт половинок с плавным выходом в игру',
  },
};

export const VARIANT_LIST: VariantConfig[] = [
  VARIANT_CONFIGS['clean-split'],
  VARIANT_CONFIGS['gate-swing'],
  VARIANT_CONFIGS['depth-slide'],
];

export interface HalfTransform {
  x: number;
  y: number;
  z: number;
  rotX: number;
  rotY: number;
  rotZ: number;
  scale: number;
  opacity: number;
}

export interface IntroFrameState {
  time: number;
  duration: number;
  progress: number;
  phaseLabel: string;
  halves: {
    leftHalf: HalfTransform;
    rightHalf: HalfTransform;
  };
  camera: {
    x: number;
    y: number;
    z: number;
    lookX: number;
    lookY: number;
    lookZ: number;
    fov: number;
  };
  fx: {
    keyLightIntensity: number;
    rimBrightness: number;
    sweepProgress: number; // -1..2 diagonal light sheen across white face
    wordmarkOpacity: number;
    wordmarkY: number;
    wordmarkTracking: number;
    shutterOpen: number; // 0 (closed) .. 1 (open game view)
    centerHairlineOpacity: number; // subtle razor split line right before parting
  };
}

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

export function easeOutCubic(t: number): number {
  const x = clamp01(t);
  return 1 - Math.pow(1 - x, 3);
}

export function easeOutQuart(t: number): number {
  const x = clamp01(t);
  return 1 - Math.pow(1 - x, 4);
}

export function easeInOutCubic(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export function easeInOutQuart(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 8 * x * x * x * x : 1 - Math.pow(-2 * x + 2, 4) / 2;
}

function makeIdentityHalf(): HalfTransform {
  return { x: 0, y: 0, z: 0, rotX: 0, rotY: 0, rotZ: 0, scale: 1, opacity: 1 };
}

/**
 * Pure deterministic choreographer for the 2-half smooth-reveal & split studio intro.
 * Both halves stay seamlessly fused during appearance & hold, then cleanly separate
 * down the center seam between the two R's (carrying their matching W halves outward).
 */
export function evaluateIntroFrame(
  variant: IntroVariantId,
  rawTime: number,
  inspectSplit: number | null = null,
): IntroFrameState {
  const config = VARIANT_CONFIGS[variant];
  const duration = config.duration;
  const t = Math.max(0, Math.min(rawTime, duration));

  if (inspectSplit !== null) {
    const s = clamp01(inspectSplit);
    const leftHalf: HalfTransform = {
      x: -0.65 * s + 0,
      y: 0,
      z: 0,
      rotX: 0,
      rotY: -0.12 * s + 0,
      rotZ: 0,
      scale: 1,
      opacity: 1,
    };
    const rightHalf: HalfTransform = {
      x: 0.65 * s,
      y: 0,
      z: 0,
      rotX: 0,
      rotY: 0.12 * s,
      rotZ: 0,
      scale: 1,
      opacity: 1,
    };
    return {
      time: config.revealEndTime + 0.4,
      duration,
      progress: 0.45,
      phaseLabel: '3D-осмотр двух половин',
      halves: { leftHalf, rightHalf },
      camera: { x: 0, y: 0.05, z: 6.3, lookX: 0, lookY: 0, lookZ: 0, fov: 35 },
      fx: {
        keyLightIntensity: 1.75,
        rimBrightness: 1.0,
        sweepProgress: 0.45,
        wordmarkOpacity: 0,
        wordmarkY: 0,
        wordmarkTracking: 0.22,
        shutterOpen: 0,
        centerHairlineOpacity: 0,
      },
    };
  }

  const leftHalf = makeIdentityHalf();
  const rightHalf = makeIdentityHalf();

  let camX = 0;
  let camY = 0.04;
  let camZ = 6.35;
  let lookX = 0;
  let lookY = -0.02;
  let lookZ = 0;
  let fov = 35;

  let keyLightIntensity = 1.75;
  let rimBrightness = 0.95;
  let sweepProgress = -1;
  let wordmarkOpacity = 0;
  let wordmarkY = 10;
  let wordmarkTracking = 0.34;
  let shutterOpen = 0;
  let centerHairlineOpacity = 0;
  let phaseLabel = 'Плавное появление';

  const revealT = clamp01(t / config.revealEndTime);
  const holdLen = config.splitStartTime - config.revealEndTime;
  const holdT = clamp01((t - config.revealEndTime) / holdLen);
  const splitT = clamp01((t - config.splitStartTime) / (duration - config.splitStartTime));

  if (variant === 'clean-split') {
    if (t < config.revealEndTime) {
      // Smooth, confident emergence of the unified whole logo
      phaseLabel = 'Плавное появление логотипа';
      const ease = easeOutQuart(revealT);
      const scale = lerp(0.86, 1.0, ease);
      const y = lerp(-0.14, 0, ease);
      const z = lerp(-0.75, 0, ease);
      const opacity = smoothstep(0.0, 0.72, revealT);

      leftHalf.scale = scale;
      leftHalf.y = y;
      leftHalf.z = z;
      leftHalf.opacity = opacity;

      rightHalf.scale = scale;
      rightHalf.y = y;
      rightHalf.z = z;
      rightHalf.opacity = opacity;

      camZ = lerp(6.65, 6.35, ease);
      keyLightIntensity = lerp(0.45, 1.75, ease);
      rimBrightness = lerp(0.25, 0.98, ease);
      sweepProgress = lerp(-0.35, 1.35, easeInOutCubic(clamp01((revealT - 0.25) / 0.75)));

      const wmIn = easeOutCubic(clamp01((revealT - 0.48) / 0.52));
      wordmarkOpacity = wmIn;
      wordmarkY = lerp(10, 0, wmIn);
      wordmarkTracking = lerp(0.32, 0.22, wmIn);
    } else if (t < config.splitStartTime) {
      // Calm, grounded studio hold with ultra-subtle breathing and razor center hairline hint
      phaseLabel = 'Пауза · показ студии';
      const drift = Math.sin(holdT * Math.PI) * 0.018;
      leftHalf.y = drift;
      rightHalf.y = drift;

      camZ = lerp(6.35, 6.18, easeInOutCubic(holdT));
      sweepProgress = lerp(1.35, 1.9, holdT);
      wordmarkOpacity = 1;
      wordmarkY = 0;
      wordmarkTracking = 0.22;
      // Subtle crisp dark split line prepares the eye right before separation
      centerHairlineOpacity = smoothstep(0.68, 0.98, holdT) * 0.65;
    } else {
      // Clean horizontal split down the center seam between both R's (carrying their W halves)
      phaseLabel = 'Разделение половин · вход в игру';
      const splitEase = easeInOutQuart(splitT);
      const offsetX = lerp(0, 3.65, splitEase);
      const offsetZ = lerp(0, 0.9, splitEase);
      const subtleTilt = lerp(0, 0.14, splitEase);
      const fadeOut = 1 - smoothstep(0.68, 0.98, splitT);

      leftHalf.x = -offsetX;
      leftHalf.z = offsetZ;
      leftHalf.rotY = -subtleTilt;
      leftHalf.opacity = fadeOut;

      rightHalf.x = offsetX;
      rightHalf.z = offsetZ;
      rightHalf.rotY = subtleTilt;
      rightHalf.opacity = fadeOut;

      camZ = lerp(6.18, 5.25, splitEase);
      fov = lerp(35, 39, splitEase);
      shutterOpen = easeInOutQuart(clamp01((splitT - 0.04) / 0.84));
      centerHairlineOpacity = (1 - smoothstep(0.0, 0.18, splitT)) * 0.65;

      const wmOut = 1 - easeOutCubic(clamp01(splitT / 0.26));
      wordmarkOpacity = wmOut;
      wordmarkY = lerp(0, 8, 1 - wmOut);
      wordmarkTracking = 0.22;
    }
  } else if (variant === 'gate-swing') {
    if (t < config.revealEndTime) {
      // Whole emblem smoothly rotates from a restrained 3/4 silhouette into dead-center front
      phaseLabel = 'Выход из объёма во фронт';
      const ease = easeOutQuart(revealT);
      const rotY = lerp(-0.58, 0, ease);
      const z = lerp(-0.9, 0, ease);
      const opacity = smoothstep(0.0, 0.62, revealT);

      // Both halves rotate rigidly around the shared origin (0,0,0) so they remain 100% locked
      leftHalf.rotY = rotY;
      leftHalf.z = z;
      leftHalf.opacity = opacity;
      rightHalf.rotY = rotY;
      rightHalf.z = z;
      rightHalf.opacity = opacity;

      camZ = lerp(6.8, 6.3, ease);
      keyLightIntensity = lerp(0.65, 1.8, ease);
      sweepProgress = lerp(-0.4, 1.2, ease);

      const wmIn = easeOutCubic(clamp01((revealT - 0.5) / 0.5));
      wordmarkOpacity = wmIn;
      wordmarkY = lerp(10, 0, wmIn);
      wordmarkTracking = lerp(0.32, 0.22, wmIn);
    } else if (t < config.splitStartTime) {
      phaseLabel = 'Фиксация знака';
      camZ = lerp(6.3, 6.12, easeInOutCubic(holdT));
      wordmarkOpacity = 1;
      wordmarkY = 0;
      wordmarkTracking = 0.22;
      centerHairlineOpacity = smoothstep(0.65, 0.98, holdT) * 0.65;
    } else {
      // Both halves swing open outward like heavy twin studio gates + part to sides
      phaseLabel = 'Распахивание створок · вход в игру';
      const splitEase = easeInOutQuart(splitT);
      const offsetX = lerp(0, 3.25, splitEase);
      const offsetZ = lerp(0, 1.75, splitEase);
      const swingY = lerp(0, 1.05, splitEase);
      const fadeOut = 1 - smoothstep(0.65, 0.98, splitT);

      leftHalf.x = -offsetX;
      leftHalf.z = offsetZ;
      leftHalf.rotY = -swingY;
      leftHalf.opacity = fadeOut;

      rightHalf.x = offsetX;
      rightHalf.z = offsetZ;
      rightHalf.rotY = swingY;
      rightHalf.opacity = fadeOut;

      camZ = lerp(6.12, 4.4, splitEase);
      fov = lerp(35, 42, splitEase);
      shutterOpen = easeInOutQuart(clamp01((splitT - 0.05) / 0.82));

      const wmOut = 1 - easeOutCubic(clamp01(splitT / 0.25));
      wordmarkOpacity = wmOut;
      wordmarkY = lerp(0, 8, 1 - wmOut);
      wordmarkTracking = 0.22;
    }
  } else {
    // Variant 3: 'depth-slide' — Ultra-clean editorial shadow-to-light reveal + parallel depth slide split
    if (t < config.revealEndTime) {
      phaseLabel = 'Проявление светом';
      const ease = easeOutCubic(revealT);
      const opacity = smoothstep(0.0, 0.55, revealT);
      const scale = lerp(0.95, 1.0, ease);

      leftHalf.scale = scale;
      leftHalf.opacity = opacity;
      rightHalf.scale = scale;
      rightHalf.opacity = opacity;

      keyLightIntensity = lerp(0.12, 1.85, easeInOutCubic(revealT));
      rimBrightness = lerp(0.15, 0.95, ease);
      sweepProgress = lerp(-0.5, 1.55, easeInOutCubic(revealT));

      const wmIn = easeOutCubic(clamp01((revealT - 0.52) / 0.48));
      wordmarkOpacity = wmIn;
      wordmarkY = lerp(8, 0, wmIn);
      wordmarkTracking = lerp(0.3, 0.22, wmIn);
    } else if (t < config.splitStartTime) {
      phaseLabel = 'Пауза · показ студии';
      camZ = lerp(6.35, 6.22, holdT);
      wordmarkOpacity = 1;
      wordmarkY = 0;
      wordmarkTracking = 0.22;
      centerHairlineOpacity = smoothstep(0.7, 0.98, holdT) * 0.55;
    } else {
      // Smooth lateral split with crisp opposite Z parallax (left drifts slightly forward, right back)
      phaseLabel = 'Расхождение по бокам · вход в игру';
      const splitEase = easeInOutQuart(splitT);
      const offsetX = lerp(0, 3.8, splitEase);
      const fadeOut = 1 - smoothstep(0.62, 0.96, splitT);

      leftHalf.x = -offsetX;
      leftHalf.z = lerp(0, 0.55, splitEase);
      leftHalf.opacity = fadeOut;

      rightHalf.x = offsetX;
      rightHalf.z = lerp(0, -0.35, splitEase);
      rightHalf.opacity = fadeOut;

      camZ = lerp(6.22, 5.55, splitEase);
      shutterOpen = easeInOutQuart(clamp01((splitT - 0.04) / 0.82));

      const wmOut = 1 - easeOutCubic(clamp01(splitT / 0.24));
      wordmarkOpacity = wmOut;
      wordmarkY = lerp(0, 6, 1 - wmOut);
      wordmarkTracking = 0.22;
    }
  }

  return {
    time: t,
    duration,
    progress: t / duration,
    phaseLabel,
    halves: { leftHalf, rightHalf },
    camera: { x: camX, y: camY, z: camZ, lookX, lookY, lookZ, fov },
    fx: {
      keyLightIntensity,
      rimBrightness,
      sweepProgress,
      wordmarkOpacity,
      wordmarkY,
      wordmarkTracking,
      shutterOpen,
      centerHairlineOpacity,
    },
  };
}
