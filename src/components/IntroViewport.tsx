import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  evaluateIntroFrame,
  IntroVariantId,
  MaterialFinishId,
  VARIANT_CONFIGS,
} from '../core/choreography';
import {
  buildLogoHalfGeometries,
  createMicroGrainTexture,
  LogoHalfId,
} from '../core/logoGeometry';
import { soundEngine } from '../core/soundEngine';

export interface PlaybackTelemetry {
  time: number;
  duration: number;
  phaseLabel: string;
}

interface IntroViewportProps {
  variant: IntroVariantId;
  finish: MaterialFinishId;
  isPlaying: boolean;
  loopPlayback: boolean;
  inspectMode: boolean;
  splitAmount: number;
  showGameBackdrop: boolean;
  studioName: string;
  studioSubtitle: string;
  transparentBackdrop?: boolean;
  seekRequest: { id: number; time: number } | null;
  onTelemetry: (telemetry: PlaybackTelemetry) => void;
  onPlaybackEnded: () => void;
}

const _vec3 = new THREE.Vector3();

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function applyFinishToMaterial(
  mat: THREE.MeshPhysicalMaterial,
  finish: MaterialFinishId,
): void {
  if (finish === 'obsidian') {
    mat.color.set('#18181F');
    mat.metalness = 0.65;
    mat.roughness = 0.28;
    mat.clearcoat = 0.85;
    mat.clearcoatRoughness = 0.14;
    mat.emissive.set('#0A0A0E');
    mat.emissiveIntensity = 0.15;
  } else if (finish === 'chrome') {
    mat.color.set('#DFE3EC');
    mat.metalness = 0.94;
    mat.roughness = 0.14;
    mat.clearcoat = 0.8;
    mat.clearcoatRoughness = 0.08;
    mat.emissive.set('#0B0C10');
    mat.emissiveIntensity = 0.08;
  } else {
    // Clean matte-satin studio white matching RoyWalss_65458616.jpg
    mat.color.set('#F5F5F7');
    mat.metalness = 0.04;
    mat.roughness = 0.24;
    mat.clearcoat = 0.72;
    mat.clearcoatRoughness = 0.14;
    mat.emissive.set('#FFFFFF');
    mat.emissiveIntensity = 0.22;
  }
  mat.needsUpdate = true;
}

export function IntroViewport({
  variant,
  finish,
  isPlaying,
  loopPlayback,
  inspectMode,
  splitAmount,
  showGameBackdrop,
  studioName,
  studioSubtitle,
  transparentBackdrop = false,
  seekRequest,
  onTelemetry,
  onPlaybackEnded,
}: IntroViewportProps) {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const [webglFailed, setWebglFailed] = useState(false);

  // Direct DOM refs synced inside rAF (zero 60Hz React re-renders)
  const wordmarkRef = useRef<HTMLDivElement | null>(null);
  const wordmarkTitleRef = useRef<HTMLHeadingElement | null>(null);
  const curtainLeftRef = useRef<HTMLDivElement | null>(null);
  const curtainRightRef = useRef<HTMLDivElement | null>(null);
  const hairlineRef = useRef<HTMLDivElement | null>(null);
  const gamePreviewRef = useRef<HTMLDivElement | null>(null);

  const stateRef = useRef({
    variant,
    finish,
    isPlaying,
    loopPlayback,
    inspectMode,
    splitAmount,
    showGameBackdrop,
    onTelemetry,
    onPlaybackEnded,
  });
  stateRef.current = {
    variant,
    finish,
    isPlaying,
    loopPlayback,
    inspectMode,
    splitAmount,
    showGameBackdrop,
    onTelemetry,
    onPlaybackEnded,
  };

  const simRef = useRef({
    time: 0,
    lastVariant: variant,
    lastFinish: finish,
    lastSeekId: -1,
    revealSoundFired: false,
    splitSoundFired: false,
    smoothSplit: splitAmount,
    lastHudSyncMs: 0,
    pauseHoldSec: 0,
  });

  useEffect(() => {
    if (seekRequest && seekRequest.id !== simRef.current.lastSeekId) {
      simRef.current.lastSeekId = seekRequest.id;
      simRef.current.time = seekRequest.time;
      simRef.current.pauseHoldSec = 0;
      const cfg = VARIANT_CONFIGS[stateRef.current.variant];
      simRef.current.revealSoundFired = seekRequest.time > 0.12;
      simRef.current.splitSoundFired = seekRequest.time > cfg.splitStartTime;
    }
  }, [seekRequest]);

  useEffect(() => {
    const mount = canvasMountRef.current;
    if (!mount) return;

    const isSoftwareGl = detectSoftwareWebGL();
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglFailed(true);
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.06;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(
      mount.clientWidth || window.innerWidth,
      mount.clientHeight || window.innerHeight,
    );
    renderer.setClearColor(0x000000, 0);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    mount.appendChild(renderer.domElement);

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setWebglFailed(true);
    };
    const handleContextRestored = () => {
      setWebglFailed(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
      35,
      (mount.clientWidth || window.innerWidth) /
        Math.max(1, mount.clientHeight || window.innerHeight),
      0.1,
      80,
    );
    camera.position.set(0, 0.16, 6.35);

    // Clean studio reflections (PMREM RoomEnvironment)
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmremGenerator.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    roomEnv.dispose();
    pmremGenerator.dispose();

    // Neutral, grounded 3-point studio lighting (no neon disco washes)
    const hemiLight = new THREE.HemisphereLight('#e4e4ec', '#18181f', 0.8);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight('#fff8f2', 1.75);
    keyLight.position.set(2.6, 3.6, 5.2);
    scene.add(keyLight);

    const rimFillLight = new THREE.DirectionalLight('#cbd5e1', 0.65);
    rimFillLight.position.set(-3.2, -1.8, -2.5);
    scene.add(rimFillLight);

    // Subtle soft studio light sweep gliding across the beveled emblem face during reveal
    const sweepLight = new THREE.PointLight('#ffffff', 0, 10, 1.5);
    sweepLight.position.set(-2.5, 1.6, 2.8);
    scene.add(sweepLight);

    const microGrain = createMicroGrainTexture();
    if (microGrain) {
      microGrain.anisotropy = renderer.capabilities.getMaxAnisotropy();
    }

    // Two seamless monolithic halves: LeftHalf (Я + left W) & RightHalf (R + right W)
    const halfIds: LogoHalfId[] = ['leftHalf', 'rightHalf'];
    const logoRoot = new THREE.Group();
    logoRoot.position.y = 0.48;
    scene.add(logoRoot);

    interface HalfRig {
      group: THREE.Group;
      faceMat: THREE.MeshPhysicalMaterial;
      sideMat: THREE.MeshStandardMaterial;
      haloMat: THREE.MeshBasicMaterial;
      mainGeo: THREE.ExtrudeGeometry;
      haloGeo: THREE.ExtrudeGeometry;
    }

    const halfRigs = {} as Record<LogoHalfId, HalfRig>;

    for (const halfId of halfIds) {
      const { main, rimHalo } = buildLogoHalfGeometries(halfId);

      const faceMat = new THREE.MeshPhysicalMaterial({
        color: '#F5F5F7',
        metalness: 0.04,
        roughness: 0.24,
        clearcoat: 0.72,
        clearcoatRoughness: 0.14,
        bumpMap: microGrain ?? undefined,
        bumpScale: 0.003,
        transparent: true,
        opacity: 1,
      });
      applyFinishToMaterial(faceMat, stateRef.current.finish);

      // Side bevels carry the authentic dark-violet-to-crimson gradient from the original logo
      const sideMat = new THREE.MeshStandardMaterial({
        color: '#ffffff',
        vertexColors: true,
        roughness: 0.3,
        metalness: 0.22,
        emissive: '#000000',
        emissiveIntensity: 0,
        transparent: true,
        opacity: 1,
      });

      // Tight backplate rim framing the white face identically to RoyWalss_65458616.jpg
      const haloMat = new THREE.MeshBasicMaterial({
        color: '#ffffff',
        vertexColors: true,
        transparent: true,
        opacity: 1,
      });

      const group = new THREE.Group();
      const mainMesh = new THREE.Mesh(main, [faceMat, sideMat]);
      const haloMesh = new THREE.Mesh(rimHalo, haloMat);
      haloMesh.position.z = -0.024;
      group.add(haloMesh);
      group.add(mainMesh);
      logoRoot.add(group);

      halfRigs[halfId] = {
        group,
        faceMat,
        sideMat,
        haloMat,
        mainGeo: main,
        haloGeo: rimHalo,
      };
    }

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.07;
    controls.enablePan = false;
    controls.minDistance = 3.0;
    controls.maxDistance = 10.5;
    controls.target.set(0, 0.44, 0);
    controls.enabled = false;

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    const handleResize = () => {
      if (!mount) return;
      const w = mount.clientWidth || window.innerWidth;
      const h = Math.max(1, mount.clientHeight || window.innerHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', handleResize);
    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => handleResize())
        : null;
    resizeObserver?.observe(mount);

    let frameId = 0;
    let disposed = false;
    let lastPerfMs = performance.now();

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (gl && typeof gl.fenceSync === 'function') {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) {
            if (sync) gl.deleteSync(sync);
            return;
          }
          const status = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
          if (status === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
      } else {
        frameId = window.setTimeout(cb, 80);
      }
    }

    const apply2DOverlays = (
      frame: ReturnType<typeof evaluateIntroFrame>,
      showGame: boolean,
    ) => {
      if (wordmarkRef.current) {
        wordmarkRef.current.style.opacity = String(frame.fx.wordmarkOpacity.toFixed(3));
        wordmarkRef.current.style.transform = `translate3d(0, ${frame.fx.wordmarkY.toFixed(1)}px, 0)`;
      }
      if (wordmarkTitleRef.current) {
        wordmarkTitleRef.current.style.letterSpacing = `${frame.fx.wordmarkTracking.toFixed(3)}em`;
      }

      if (hairlineRef.current) {
        hairlineRef.current.style.opacity = String(frame.fx.centerHairlineOpacity.toFixed(3));
      }

      const open = showGame ? frame.fx.shutterOpen : 0;
      if (curtainLeftRef.current && curtainRightRef.current) {
        const pct = (open * 102).toFixed(2);
        curtainLeftRef.current.style.transform = `translate3d(-${pct}%, 0, 0)`;
        curtainRightRef.current.style.transform = `translate3d(${pct}%, 0, 0)`;
        const edgeVisible = open > 0.006 && open < 0.96;
        curtainLeftRef.current.style.borderRightColor = edgeVisible
          ? 'rgba(255, 255, 255, 0.08)'
          : 'transparent';
        curtainRightRef.current.style.borderLeftColor = edgeVisible
          ? 'rgba(255, 255, 255, 0.08)'
          : 'transparent';
      }

      if (gamePreviewRef.current) {
        const scale = 1.04 - open * 0.04;
        gamePreviewRef.current.style.transform = `scale(${scale.toFixed(4)})`;
      }
    };

    const tick = () => {
      if (disposed) return;

      const nowMs = performance.now();
      const dt = Math.min(0.08, Math.max(0.001, (nowMs - lastPerfMs) / 1000));
      lastPerfMs = nowMs;

      const props = stateRef.current;
      const sim = simRef.current;

      if (sim.lastFinish !== props.finish) {
        sim.lastFinish = props.finish;
        for (const id of halfIds) {
          applyFinishToMaterial(halfRigs[id].faceMat, props.finish);
        }
      }

      if (sim.lastVariant !== props.variant) {
        sim.lastVariant = props.variant;
        sim.time = 0;
        sim.pauseHoldSec = 0;
        sim.revealSoundFired = false;
        sim.splitSoundFired = false;
      }

      const cfg = VARIANT_CONFIGS[props.variant];

      if (!props.inspectMode && props.isPlaying) {
        if (sim.time < cfg.duration) {
          sim.time = Math.min(cfg.duration, sim.time + dt);

          if (!sim.revealSoundFired && sim.time >= 0.06) {
            sim.revealSoundFired = true;
            soundEngine.playReveal();
          }
          if (!sim.splitSoundFired && sim.time >= cfg.splitStartTime) {
            sim.splitSoundFired = true;
            soundEngine.playSplit();
          }
        } else if (props.loopPlayback) {
          sim.pauseHoldSec += dt;
          if (sim.pauseHoldSec >= 1.1) {
            sim.time = 0;
            sim.pauseHoldSec = 0;
            sim.revealSoundFired = false;
            sim.splitSoundFired = false;
          }
        } else {
          props.onPlaybackEnded();
        }
      }

      sim.smoothSplit = THREE.MathUtils.damp(sim.smoothSplit, props.splitAmount, 8.5, dt);

      const frame = evaluateIntroFrame(
        props.variant,
        sim.time,
        props.inspectMode ? sim.smoothSplit : null,
      );

      for (const id of halfIds) {
        const rig = halfRigs[id];
        const h = frame.halves[id];
        rig.group.position.set(h.x, h.y, h.z);
        rig.group.rotation.set(h.rotX, h.rotY, h.rotZ);
        rig.group.scale.setScalar(h.scale);
        rig.group.visible = h.opacity > 0.005;

        rig.faceMat.opacity = h.opacity;
        rig.sideMat.opacity = h.opacity;
        rig.haloMat.opacity = h.opacity * frame.fx.rimBrightness;
      }

      keyLight.intensity = frame.fx.keyLightIntensity;

      // Subtle directional light sheen moving across the face during appearance
      const sweep = frame.fx.sweepProgress;
      if (sweep > -0.35 && sweep < 1.65) {
        sweepLight.position.set(-2.4 + sweep * 3.4, 1.5 - sweep * 1.1, 2.8);
        sweepLight.intensity =
          Math.sin(THREE.MathUtils.clamp((sweep + 0.35) / 2.0, 0, 1) * Math.PI) * 5.2;
      } else {
        sweepLight.intensity = 0;
      }

      const portraitScale =
        camera.aspect < 0.95 ? Math.min(2.15, 0.95 / Math.max(0.38, camera.aspect)) : 1;

      if (props.inspectMode) {
        if (!controls.enabled) {
          controls.enabled = true;
          camera.fov = 35;
          camera.position.set(0, 0.32, 6.2 * portraitScale);
          camera.updateProjectionMatrix();
        }
        controls.update();
      } else {
        if (controls.enabled) {
          controls.enabled = false;
        }
        camera.position.set(
          frame.camera.x * portraitScale,
          frame.camera.y + 0.16,
          frame.camera.z * portraitScale,
        );
        _vec3.set(frame.camera.lookX, frame.camera.lookY + 0.16, frame.camera.lookZ);
        camera.lookAt(_vec3);
        if (Math.abs(camera.fov - frame.camera.fov) > 0.05) {
          camera.fov = frame.camera.fov;
          camera.updateProjectionMatrix();
        }
      }

      apply2DOverlays(frame, props.showGameBackdrop && !props.inspectMode);

      renderer.render(scene, camera);

      if (nowMs - sim.lastHudSyncMs > 90) {
        sim.lastHudSyncMs = nowMs;
        props.onTelemetry({
          time: sim.time,
          duration: cfg.duration,
          phaseLabel: frame.phaseLabel,
        });
      }

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      window.removeEventListener('resize', handleResize);
      resizeObserver?.disconnect();
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);

      controls.dispose();
      envTarget.dispose();
      if (microGrain) microGrain.dispose();

      for (const id of halfIds) {
        const rig = halfRigs[id];
        rig.mainGeo.dispose();
        rig.haloGeo.dispose();
        rig.faceMat.dispose();
        rig.sideMat.dispose();
        rig.haloMat.dispose();
      }

      renderer.dispose();
      if (renderer.domElement.parentNode === mount) {
        mount.removeChild(renderer.domElement);
      }
    };
  }, []);

  return (
    <div
      className={`relative w-full h-full overflow-hidden select-none ${
        transparentBackdrop ? 'bg-transparent' : 'bg-[#060608]'
      }`}
      data-testid="intro-stage"
      data-variant={variant}
      data-mode={inspectMode ? 'inspect' : 'cinema'}
    >
      {!transparentBackdrop && (
      <div
        ref={gamePreviewRef}
        aria-hidden="true"
        className="absolute inset-0 z-0 pointer-events-none"
        style={{
          background:
            'linear-gradient(180deg, #1b2230 0%, #242e3f 48%, #151a24 52%, #0e1118 100%)',
        }}
      >
        <svg
          className="w-full h-full opacity-90"
          viewBox="0 0 1440 900"
          preserveAspectRatio="xMidYMid slice"
          fill="none"
        >
          {/* Minimal architectural Roblox-style daylight/dusk map silhouette in neutral slate */}
          <rect width="1440" height="510" fill="#1b2333" />
          <rect y="510" width="1440" height="390" fill="#121620" />
          <path
            d="M0 510 L90 510 L90 430 L175 430 L175 475 L290 475 L290 390 L385 390 L385 495 L535 495 L535 460 L610 460 L610 510 L830 510 L830 460 L905 460 L905 495 L1055 495 L1055 390 L1150 390 L1150 475 L1265 475 L1265 430 L1350 430 L1350 510 L1440 510 Z"
            fill="#151b28"
          />
          <line x1="0" y1="510" x2="1440" y2="510" stroke="#334155" strokeWidth="1" />
        </svg>

        <div className="absolute inset-x-0 top-[44%] -translate-y-1/2 flex flex-col items-center text-center px-6">
          <p className="font-display text-xl sm:text-2xl font-medium tracking-[0.16em] text-zinc-200 uppercase">
            Игровой мир
          </p>
          <p className="mt-1.5 text-xs sm:text-sm text-zinc-400">
            Сцена игры открыта
          </p>
        </div>
      </div>
      )}

      {/* Layer 1: Twin Matte Black Curtains that part cleanly with the two logo halves */}
      <div
        ref={curtainLeftRef}
        aria-hidden="true"
        className="absolute inset-y-0 left-0 w-1/2 z-[1] bg-[#060608] border-r border-transparent pointer-events-none"
      />
      <div
        ref={curtainRightRef}
        aria-hidden="true"
        className="absolute inset-y-0 right-0 w-1/2 z-[1] bg-[#060608] border-l border-transparent pointer-events-none"
      />

      {/* Layer 2: Dedicated Isolated Three.js WebGL Mount */}
      <div
        ref={canvasMountRef}
        className={`absolute inset-0 z-[2] ${
          inspectMode ? 'cursor-grab active:cursor-grabbing' : 'pointer-events-none'
        }`}
        data-testid="webgl-canvas-mount"
      />

      {/* Graceful fallback if WebGL unavailable */}
      {webglFailed && (
        <div className="absolute inset-0 z-[4] flex flex-col items-center justify-center bg-[#060608] text-center p-6">
          <img
            src="/assets/aistudio/RoyWalss_65458616.jpg"
            alt="Логотип RoyWals"
            referrerPolicy="no-referrer"
            className="w-40 h-40 object-contain rounded-xl border border-white/10"
          />
          <p className="mt-4 text-sm text-zinc-400">
            WebGL временно недоступен — показан резервный вид логотипа.
          </p>
        </div>
      )}

      {/* Layer 3: Understated 2D Typography & Razor Seam Hint */}
      <div className="absolute inset-0 z-[3] pointer-events-none overflow-hidden">
        {/* Crisp subtle dark vertical hairline across center right before the halves part */}
        <div
          ref={hairlineRef}
          className="absolute left-1/2 top-[22%] h-[36%] w-[2px] -translate-x-1/2 bg-[#060608] opacity-0"
        />

        {/* Clean Studio Wordmark positioned below the W emblem */}
        <div
          ref={wordmarkRef}
          className="absolute inset-x-0 top-[63%] sm:top-[67%] flex flex-col items-center text-center px-4 opacity-0"
        >
          <h2
            ref={wordmarkTitleRef}
            className="font-display text-xl sm:text-3xl font-medium text-zinc-100 uppercase tracking-[0.22em]"
          >
            {studioName}
          </h2>
          {studioSubtitle.trim() && (
            <p className="mt-1.5 text-[10px] sm:text-xs font-medium tracking-[0.3em] text-zinc-400 uppercase">
              {studioSubtitle}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
