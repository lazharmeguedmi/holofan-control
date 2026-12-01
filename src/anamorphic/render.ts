// Anamorphic ("naked-eye 3D") animation generator for a single hologram fan.
//
// A logo/photo becomes a solid 3D object: the picture is the front face and an
// extruded, darker body gives it depth. It's drawn with real perspective from a
// camera, and the whole scene is tilted for where the audience stands (below,
// level with, or above the fan), so the object looks like it's floating at
// them, not printed flat. Black stays black, and black = see-through on the fan.
//
// Pure TypeScript (no WebGL), so it runs the same on web and on the phone.

export type Effect = 'spin' | 'float' | 'swing' | 'popout';
export type Viewer = 'below' | 'level' | 'above';
export type Keying = 'black' | 'white' | 'none';

export const EFFECTS: Array<{ id: Effect; label: string; hint: string }> = [
  { id: 'float', label: 'Float', hint: 'Hovers and gently turns toward the audience' },
  { id: 'spin', label: '3D spin', hint: 'Full turn, showing its depth' },
  { id: 'swing', label: 'Swing', hint: 'Turns left and right like a sign' },
  { id: 'popout', label: 'Pop-out', hint: 'Flies out toward the viewer and back' },
];

export const VIEWERS: Array<{ id: Viewer; label: string; tilt: number }> = [
  { id: 'below', label: 'Audience below (fan up high)', tilt: -18 },
  { id: 'level', label: 'Audience at eye level', tilt: 0 },
  { id: 'above', label: 'Audience above (fan low)', tilt: 18 },
];

export interface SourceImage {
  width: number;
  height: number;
  rgba: Uint8Array | Uint8ClampedArray;
}

export interface AnamorphicOptions {
  effect: Effect;
  viewer: Viewer;
  /** Extrusion thickness, 0 (flat card) .. 1 (deep block). */
  depth: number;
  keying: Keying;
  /** How much of the disc the object fills, 0.4 .. 1. */
  scale?: number;
}

type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const DEG = Math.PI / 180;

function rotX(v: V3, a: number): V3 {
  const c = Math.cos(a), s = Math.sin(a);
  return [v[0], v[1] * c - v[2] * s, v[1] * s + v[2] * c];
}
function rotY(v: V3, a: number): V3 {
  const c = Math.cos(a), s = Math.sin(a);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
}

/** Make background see-through: returns per-pixel alpha 0..1 and keeps colours. */
export function keyImage(img: SourceImage, keying: Keying): Float32Array {
  const n = img.width * img.height;
  const a = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const r = img.rgba[i * 4], g = img.rgba[i * 4 + 1], b = img.rgba[i * 4 + 2];
    const srcA = img.rgba[i * 4 + 3] / 255;
    let k = 1;
    if (keying === 'black') {
      const m = Math.max(r, g, b);
      k = m < 18 ? 0 : m < 50 ? (m - 18) / 32 : 1;
    } else if (keying === 'white') {
      const m = Math.min(r, g, b);
      k = m > 238 ? 0 : m > 205 ? (238 - m) / 33 : 1;
    }
    a[i] = k * srcA;
  }
  return a;
}

interface Pose {
  yaw: number; // degrees
  pitch: number;
  y: number; // vertical offset, object units
  dist: number; // camera distance multiplier (smaller = closer = bigger)
}

export function poseAt(effect: Effect, viewer: Viewer, t: number): Pose {
  const tilt = VIEWERS.find((v) => v.id === viewer)!.tilt;
  const w = 2 * Math.PI * t;
  switch (effect) {
    case 'spin':
      return { yaw: 360 * t, pitch: tilt, y: 0.04 * Math.sin(w), dist: 1 };
    case 'swing':
      return { yaw: 45 * Math.sin(w), pitch: tilt, y: 0, dist: 1 };
    case 'popout': {
      const e = 0.5 - 0.5 * Math.cos(w); // 0 -> 1 -> 0
      return { yaw: 20 * Math.sin(w), pitch: tilt * (1 - 0.5 * e), y: 0, dist: 1.6 - 0.95 * e };
    }
    case 'float':
    default:
      return { yaw: 28 * Math.sin(w), pitch: tilt + 7 * Math.sin(2 * w), y: 0.06 * Math.sin(w), dist: 1 };
  }
}

/**
 * Render one frame (size x size RGBA) at loop position t (0..1).
 * `alpha` comes from keyImage() and can be reused across frames.
 */
export function renderFrame(img: SourceImage, alpha: Float32Array, size: number, t: number, o: AnamorphicOptions): Uint8ClampedArray {
  const out = new Uint8ClampedArray(size * size * 4);
  for (let i = 3; i < out.length; i += 4) out[i] = 255;
  const pose = poseAt(o.effect, o.viewer, t);
  const aspect = img.width / img.height;
  const hw = aspect >= 1 ? 1 : aspect; // half width / height in object units
  const hh = aspect >= 1 ? 1 / aspect : 1;
  const thick = 0.05 + 0.55 * Math.max(0, Math.min(1, o.depth));
  const camDist = 4 * pose.dist;
  // focal length so the object at rest fills `scale` of the disc
  const f = ((o.scale ?? 1.2) * size * 0.5 * 4) / Math.SQRT2;
  const cx = size / 2, cy = size / 2;

  const xf = (v: V3): V3 => {
    let p = rotY(v, pose.yaw * DEG);
    p = rotX(p, pose.pitch * DEG);
    return [p[0], p[1] + pose.y, p[2] + camDist];
  };

  // Slices back-to-front: the body (darker) then the front face.
  const slices = Math.max(1, Math.round(4 + thick * 40));
  const layers: Array<{ z: number; shade: number; face: boolean }> = [];
  for (let k = 0; k <= slices; k++) {
    const z = thick / 2 - (thick * k) / slices; // +z = back, -z = front
    layers.push({ z, shade: k === slices ? 1 : 0.32 + 0.25 * (k / slices), face: k === slices });
  }
  // Also draw the back face (mirrored picture) when the object is turned around.
  const yawN = ((pose.yaw % 360) + 360) % 360;
  const backVisible = yawN > 90 && yawN < 270;
  if (backVisible) layers.reverse();

  const W = img.width, H = img.height;
  for (const L of layers) {
    const P0 = xf([0, 0, L.z]);
    const U = sub(xf([hw, 0, L.z]), P0);
    const V = sub(xf([0, hh, L.z]), P0);
    const n = cross(U, V);
    const vn = cross(V, n);
    const nu = cross(n, U);
    const uvn = dot(U, vn);
    const vnu = dot(V, nu);
    const nP0 = dot(n, P0);
    // screen bounding box of this slice
    let x0 = size, x1 = 0, y0 = size, y1 = 0;
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const p: V3 = [P0[0] + a * U[0] + b * V[0], P0[1] + a * U[1] + b * V[1], P0[2] + a * U[2] + b * V[2]];
      if (p[2] <= 0.05) continue;
      const sx = cx + (f * p[0]) / p[2];
      const sy = cy - (f * p[1]) / p[2];
      x0 = Math.min(x0, sx); x1 = Math.max(x1, sx); y0 = Math.min(y0, sy); y1 = Math.max(y1, sy);
    }
    const bx0 = Math.max(0, Math.floor(x0)), bx1 = Math.min(size - 1, Math.ceil(x1));
    const by0 = Math.max(0, Math.floor(y0)), by1 = Math.min(size - 1, Math.ceil(y1));
    // facing factor: front face brighter when it faces the camera
    const facing = Math.abs(n[2]) / Math.hypot(n[0], n[1], n[2]);
    const shade = L.face ? 0.55 + 0.45 * facing : L.shade * (0.7 + 0.3 * (1 - facing));
    for (let py = by0; py <= by1; py++) {
      for (let px = bx0; px <= bx1; px++) {
        const d: V3 = [(px + 0.5 - cx) / f, (cy - py - 0.5) / f, 1];
        const nd = dot(n, d);
        if (Math.abs(nd) < 1e-9) continue;
        const tt = nP0 / nd;
        const X: V3 = [d[0] * tt - P0[0], d[1] * tt - P0[1], d[2] * tt - P0[2]];
        const u = dot(X, vn) / uvn;
        const v = dot(X, nu) / vnu;
        if (u < -1 || u > 1 || v < -1 || v > 1) continue;
        let sxImg = ((u + 1) / 2) * (W - 1);
        if (backVisible && L.face) sxImg = W - 1 - sxImg;
        const syImg = ((1 - v) / 2) * (H - 1);
        const si = Math.round(syImg) * W + Math.round(sxImg);
        const a = alpha[si];
        if (a <= 0.02) continue;
        const o4 = (py * size + px) * 4;
        const k = a * shade;
        out[o4] = out[o4] * (1 - a) + img.rgba[si * 4] * k;
        out[o4 + 1] = out[o4 + 1] * (1 - a) + img.rgba[si * 4 + 1] * k;
        out[o4 + 2] = out[o4 + 2] * (1 - a) + img.rgba[si * 4 + 2] * k;
      }
    }
  }
  return out;
}

/** Frames per loop for a given length in seconds at the fan's 20 fps. */
export function frameCount(seconds: number) {
  return Math.max(1, Math.round(seconds * 20));
}
