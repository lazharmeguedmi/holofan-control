// "What will the fan actually show?" Simulates the LED disc: the picture is
// sampled only where LEDs are (angle steps x LEDs per blade), colours are cut
// to the fan's bit depth, and black becomes see-through (shows the room).
// Output is a BMP data URI so it can be shown by <Image> on web, Android and iOS.

import { Profile } from '../encoder/bin';

const ROOM = [14, 16, 22]; // what "see-through" looks like: a dim room

export interface PreviewMaps {
  size: number;
  /** For every preview pixel: source pixel index in the working image, -1 = outside disc. */
  src: Int32Array;
}

/** Precompute preview -> source lookups for a flat fan (polar, outer LED first). */
export function previewMaps(p: Profile, W: number, size = 200): PreviewMaps {
  const src = new Int32Array(size * size).fill(-1);
  const c = size / 2;
  const discR = size / 2 - 1;
  const r0 = (W - 4) / 2;
  const dr = r0 / p.cols;
  const step = (2 * Math.PI) / p.rows;
  const cx = Math.floor(W / 2);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x + 0.5 - c;
      const dy = c - (y + 0.5);
      const d = Math.hypot(dx, dy);
      if (d > discR) continue;
      // which LED (radius step) and which blade angle step lights this spot
      const led = Math.min(p.cols - 1, Math.floor(((discR - d) / discR) * p.cols));
      let a = Math.atan2(dy, dx);
      if (a < 0) a += 2 * Math.PI;
      const row = Math.round(a / step) % p.rows;
      const ang = row * step;
      const rad = r0 - led * dr;
      const px = Math.trunc(rad * Math.cos(ang) + cx);
      const py = Math.trunc(cx - rad * Math.sin(ang));
      if (px > 0 && px < W && py > 0 && py < W) src[y * size + x] = (py - 1) * W + px - 1;
    }
  }
  return { size, src };
}

/** One preview frame as a 24-bit BMP data URI. */
export function previewFrame(maps: PreviewMaps, rgba: Uint8Array | Uint8ClampedArray, bits: number): string {
  const { size, src } = maps;
  const q = 8 - bits;
  const rowBytes = (size * 3 + 3) & ~3;
  const pixOff = 54;
  const fileSize = pixOff + rowBytes * size;
  const b = new Uint8Array(fileSize);
  const dv = new DataView(b.buffer);
  b[0] = 0x42; b[1] = 0x4d;
  dv.setUint32(2, fileSize, true);
  dv.setUint32(10, pixOff, true);
  dv.setUint32(14, 40, true);
  dv.setInt32(18, size, true);
  dv.setInt32(22, -size, true); // top-down
  dv.setUint16(26, 1, true);
  dv.setUint16(28, 24, true);
  dv.setUint32(34, rowBytes * size, true);
  for (let y = 0; y < size; y++) {
    let o = pixOff + y * rowBytes;
    for (let x = 0; x < size; x++) {
      const s = src[y * size + x];
      let r = 0, g = 0, bl = 0;
      if (s >= 0) {
        const i = s * 4;
        r = (rgba[i] >> q) << q;
        g = (rgba[i + 1] >> q) << q;
        bl = (rgba[i + 2] >> q) << q;
      }
      if (r + g + bl < 24) {
        // dark LEDs are invisible: you see the room behind the fan
        const outside = s < 0 && Math.hypot(x - size / 2, y - size / 2) > size / 2 - 1;
        r = outside ? 5 : ROOM[0]; g = outside ? 7 : ROOM[1]; bl = outside ? 13 : ROOM[2];
      }
      b[o++] = bl; b[o++] = g; b[o++] = r;
    }
  }
  return 'data:image/bmp;base64,' + toBase64(b);
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
export function toBase64(b: Uint8Array): string {
  let out = '';
  let i = 0;
  for (; i + 2 < b.length; i += 3) {
    const n = (b[i] << 16) | (b[i + 1] << 8) | b[i + 2];
    out += B64[n >> 18] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63] + B64[n & 63];
  }
  if (i < b.length) {
    const n = (b[i] << 16) | ((b[i + 1] ?? 0) << 8);
    out += B64[n >> 18] + B64[(n >> 12) & 63] + (i + 1 < b.length ? B64[(n >> 6) & 63] : '=') + '=';
  }
  return out;
}
