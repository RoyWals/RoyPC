import * as THREE from 'three';

export type LogoHalfId = 'leftHalf' | 'rightHalf';
export type ExportPngPartId = 'full' | 'leftHalf' | 'rightHalf';

/**
 * Seamless monolithic right half of the RoyWalss RRW emblem (x >= 0).
 * Combines the right R cleanly with its lower right half of the W into ONE continuous solid shape
 * with zero horizontal waist seam, splitting cleanly down the vertical centerline x = 0.
 */
function buildRightHalfShape(inflate = 0): THREE.Shape {
  const s = new THREE.Shape();
  const inf = inflate;

  // Outer silhouette starting at top-center seam (x = 0)
  s.moveTo(0, 0.98 + inf);
  // Top flat bar of R
  s.lineTo(0.45 + inf * 0.5, 0.98 + inf);
  // Upper-right rounded bow of R
  s.bezierCurveTo(
    0.79 + inf,
    0.97 + inf,
    0.85 + inf,
    0.79 + inf * 0.4,
    0.84 + inf,
    0.61,
  );
  // Lower bow curving inward to the waist notch
  s.bezierCurveTo(
    0.83 + inf,
    0.42 - inf * 0.3,
    0.73 + inf,
    0.31 - inf * 0.2,
    0.58 + inf * 0.75,
    0.27,
  );
  // Sharp outer shoulder elbow
  s.lineTo(0.81 + inf, 0.0);
  // Continuous diagonal leg down to the bottom-right foot of W
  s.lineTo(0.47 + inf * 0.8, -0.98 - inf);
  // Flat bottom foot of W
  s.lineTo(0.27 - inf * 0.5, -0.98 - inf);
  // Inner upward diagonal meeting the centerline apex of W
  s.lineTo(0, -0.35 - inf * 0.8);
  // Clean vertical split seam up the center between the two R's
  s.lineTo(0, 0.98 + inf);
  s.closePath();

  // Hole 1: Upper D-shaped counter inside the R bowl
  const hi = -inflate * 0.6;
  const upperHole = new THREE.Path();
  upperHole.moveTo(0.21 - hi, 0.76 + hi);
  upperHole.lineTo(0.42 + hi * 0.5, 0.76 + hi);
  upperHole.bezierCurveTo(
    0.54 + hi,
    0.75 + hi,
    0.56 + hi,
    0.68,
    0.56 + hi,
    0.625,
  );
  upperHole.bezierCurveTo(
    0.56 + hi,
    0.57,
    0.54 + hi,
    0.50 - hi,
    0.42 + hi * 0.5,
    0.49 - hi,
  );
  upperHole.lineTo(0.21 - hi, 0.49 - hi);
  upperHole.closePath();
  s.holes.push(upperHole);

  // Hole 2: Lower diamond/pentagon counter between the spine and outer R/W leg
  const lowerHole = new THREE.Path();
  lowerHole.moveTo(0.21 - hi, 0.24 + hi * 0.5);
  lowerHole.lineTo(0.37 + hi * 0.4, 0.24 + hi * 0.5);
  lowerHole.lineTo(0.51 + hi * 0.5, 0.0);
  lowerHole.lineTo(0.34, -0.57 - hi * 0.75);
  lowerHole.lineTo(0.21 - hi, -0.15 - hi * 0.2);
  lowerHole.closePath();
  s.holes.push(lowerHole);

  return s;
}

/**
 * Exact horizontal mirror of the right half (x <= 0) with matched winding for identical normals.
 */
function buildLeftHalfShape(inflate = 0): THREE.Shape {
  const s = new THREE.Shape();
  const inf = inflate;

  s.moveTo(0, -0.35 - inf * 0.8);
  s.lineTo(-(0.27 - inf * 0.5), -0.98 - inf);
  s.lineTo(-(0.47 + inf * 0.8), -0.98 - inf);
  s.lineTo(-(0.81 + inf), 0.0);
  s.lineTo(-(0.58 + inf * 0.75), 0.27);
  s.bezierCurveTo(
    -(0.73 + inf),
    0.31 - inf * 0.2,
    -(0.83 + inf),
    0.42 - inf * 0.3,
    -(0.84 + inf),
    0.61,
  );
  s.bezierCurveTo(
    -(0.85 + inf),
    0.79 + inf * 0.4,
    -(0.79 + inf),
    0.97 + inf,
    -(0.45 + inf * 0.5),
    0.98 + inf,
  );
  s.lineTo(0, 0.98 + inf);
  s.lineTo(0, -0.35 - inf * 0.8);
  s.closePath();

  const hi = -inflate * 0.6;
  const upperHole = new THREE.Path();
  upperHole.moveTo(-(0.21 - hi), 0.49 - hi);
  upperHole.lineTo(-(0.42 + hi * 0.5), 0.49 - hi);
  upperHole.bezierCurveTo(
    -(0.54 + hi),
    0.50 - hi,
    -(0.56 + hi),
    0.57,
    -(0.56 + hi),
    0.625,
  );
  upperHole.bezierCurveTo(
    -(0.56 + hi),
    0.68,
    -(0.54 + hi),
    0.75 + hi,
    -(0.42 + hi * 0.5),
    0.76 + hi,
  );
  upperHole.lineTo(-(0.21 - hi), 0.76 + hi);
  upperHole.closePath();
  s.holes.push(upperHole);

  const lowerHole = new THREE.Path();
  lowerHole.moveTo(-(0.21 - hi), -0.15 - hi * 0.2);
  lowerHole.lineTo(-0.34, -0.57 - hi * 0.75);
  lowerHole.lineTo(-(0.51 + hi * 0.5), 0.0);
  lowerHole.lineTo(-(0.37 + hi * 0.4), 0.24 + hi * 0.5);
  lowerHole.lineTo(-(0.21 - hi), 0.24 + hi * 0.5);
  lowerHole.closePath();
  s.holes.push(lowerHole);

  return s;
}

export function getLogoHalfShape(part: LogoHalfId, inflate = 0): THREE.Shape {
  return part === 'leftHalf' ? buildLeftHalfShape(inflate) : buildRightHalfShape(inflate);
}

/**
 * Applies the restrained dark-violet (#58187A) to deep-crimson (#B81020) vertical gradient
 * directly from RoyWalss_65458616.jpg — rich and grounded, never neon bubblegum pink.
 */
function applyVerticalBrandGradientColors(geometry: THREE.BufferGeometry): void {
  const pos = geometry.attributes.position;
  const count = pos.count;
  const colors = new Float32Array(count * 3);
  const topColor = new THREE.Color('#5A1A8A'); // Deep restrained purple at top of R's
  const midColor = new THREE.Color('#7C1442'); // Dark burgundy-plum at waist
  const botColor = new THREE.Color('#C21222'); // Rich crimson red at bottom of W
  const tmp = new THREE.Color();

  for (let i = 0; i < count; i++) {
    const y = pos.getY(i);
    const t = THREE.MathUtils.clamp((y + 1.02) / 2.04, 0, 1);
    if (t >= 0.5) {
      tmp.copy(midColor).lerp(topColor, (t - 0.5) * 2);
    } else {
      tmp.copy(botColor).lerp(midColor, t * 2);
    }
    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }

  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

export interface LogoHalfGeometries {
  main: THREE.ExtrudeGeometry;
  rimHalo: THREE.ExtrudeGeometry;
}

/**
 * Builds beveled 3D geometries for one seamless half (`leftHalf` or `rightHalf`).
 * When both halves sit at x = 0, their flat center cut closes into one solid emblem.
 */
export function buildLogoHalfGeometries(part: LogoHalfId): LogoHalfGeometries {
  const mainShape = getLogoHalfShape(part, 0);
  const main = new THREE.ExtrudeGeometry(mainShape, {
    depth: 0.22,
    curveSegments: 28,
    bevelEnabled: true,
    bevelThickness: 0.022,
    bevelSize: 0.009,
    bevelSegments: 3,
  });
  main.translate(0, 0, -0.11);
  main.computeVertexNormals();
  applyVerticalBrandGradientColors(main);

  // Subtle back-rim outline plate matching the tight purple-to-red stroke of the original logo
  const haloShape = getLogoHalfShape(part, 0.032);
  const rimHalo = new THREE.ExtrudeGeometry(haloShape, {
    depth: 0.14,
    curveSegments: 24,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.008,
    bevelSegments: 2,
  });
  rimHalo.translate(0, 0, -0.115);
  rimHalo.computeVertexNormals();
  applyVerticalBrandGradientColors(rimHalo);

  return { main, rimHalo };
}

/**
 * Procedural fine brushed-stone / satin-ceramic bump texture (zero external files).
 */
export function createMicroGrainTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, size, size);

  for (let y = 0; y < size; y++) {
    const streak = 122 + Math.floor(Math.sin(y * 11.3) * 8);
    ctx.fillStyle = `rgb(${streak},${streak},${streak})`;
    ctx.fillRect(0, y, size, 1);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(2, 2);
  return texture;
}

/**
 * Serializes the two seamless halves (`LeftHalf`, `RightHalf`) into a Wavefront `.OBJ`
 * file ready to import into Roblox Studio Asset Manager as two MeshParts.
 */
export function exportLogoToOBJ(): string {
  const lines: string[] = [
    '# RoyWalss Studios 3D Emblem (2 Seamless Halves for Roblox Studio)',
    '# Objects: LeftHalf (Mirrored R + Left W), RightHalf (Right R + Right W)',
    '',
  ];

  let vertexOffset = 1;
  let normalOffset = 1;

  const appendGeometry = (name: string, rawGeo: THREE.BufferGeometry) => {
    lines.push(`o ${name}`);
    const geo = rawGeo.index ? rawGeo.toNonIndexed() : rawGeo;
    const pos = geo.attributes.position;
    const norm = geo.attributes.normal;
    const count = pos.count;

    for (let i = 0; i < count; i++) {
      lines.push(
        `v ${pos.getX(i).toFixed(4)} ${pos.getY(i).toFixed(4)} ${pos.getZ(i).toFixed(4)}`,
      );
    }
    if (norm) {
      for (let i = 0; i < count; i++) {
        lines.push(
          `vn ${norm.getX(i).toFixed(4)} ${norm.getY(i).toFixed(4)} ${norm.getZ(i).toFixed(4)}`,
        );
      }
    }

    for (let i = 0; i < count; i += 3) {
      const v1 = vertexOffset + i;
      const v2 = vertexOffset + i + 1;
      const v3 = vertexOffset + i + 2;
      if (norm) {
        const n1 = normalOffset + i;
        const n2 = normalOffset + i + 1;
        const n3 = normalOffset + i + 2;
        lines.push(`f ${v1}//${n1} ${v2}//${n2} ${v3}//${n3}`);
      } else {
        lines.push(`f ${v1} ${v2} ${v3}`);
      }
    }

    vertexOffset += count;
    if (norm) normalOffset += count;
    if (geo !== rawGeo) geo.dispose();
    lines.push('');
  };

  const left = buildLogoHalfGeometries('leftHalf');
  const right = buildLogoHalfGeometries('rightHalf');

  appendGeometry('LeftHalf', left.main);
  appendGeometry('RightHalf', right.main);

  left.main.dispose();
  left.rimHalo.dispose();
  right.main.dispose();
  right.rimHalo.dispose();

  return lines.join('\n');
}

/**
 * Renders a crisp 1024x1024 transparent PNG of `leftHalf`, `rightHalf`, or `full`
 * with the subtle dark-purple-to-crimson outline for 2D/Hybrid Roblox ScreenGui.
 */
export function renderLogoPartPngDataUrl(part: ExportPngPartId): string | null {
  if (typeof document === 'undefined') return null;
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, size, size);
  const cx = size / 2;
  const cy = size / 2;
  const scale = size * 0.38;

  const toX = (x: number) => cx + x * scale;
  const toY = (y: number) => cy - y * scale;

  const drawShapeToCtx = (shape: THREE.Shape) => {
    const pts = shape.getPoints(36);
    if (pts.length === 0) return;
    ctx.moveTo(toX(pts[0].x), toY(pts[0].y));
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(toX(pts[i].x), toY(pts[i].y));
    }
    ctx.closePath();

    for (const hole of shape.holes) {
      const hpts = hole.getPoints(28);
      if (hpts.length === 0) continue;
      ctx.moveTo(toX(hpts[0].x), toY(hpts[0].y));
      for (let i = 1; i < hpts.length; i++) {
        ctx.lineTo(toX(hpts[i].x), toY(hpts[i].y));
      }
      ctx.closePath();
    }
  };

  const targetParts: LogoHalfId[] =
    part === 'full' ? ['leftHalf', 'rightHalf'] : [part];

  const grad = ctx.createLinearGradient(0, toY(1.05), 0, toY(-1.05));
  grad.addColorStop(0, '#5A1A8A');
  grad.addColorStop(0.5, '#7C1442');
  grad.addColorStop(1, '#C21222');

  ctx.save();
  ctx.beginPath();
  for (const p of targetParts) {
    drawShapeToCtx(getLogoHalfShape(p, 0));
  }
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.lineWidth = 24;
  ctx.strokeStyle = grad;
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  for (const p of targetParts) {
    drawShapeToCtx(getLogoHalfShape(p, 0));
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.fill('evenodd');
  ctx.restore();

  return canvas.toDataURL('image/png');
}
