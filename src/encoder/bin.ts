// .bin encoder for LED hologram fans (the 5DDisplayer format).
// Ported from python/holofan.py in https://github.com/192-164-1-1/HoloFan
// (MIT License, Copyright (c) the HoloFan authors). Profile 5 output there is
// byte-identical to the vendor tool and plays on hardware; other profiles are
// implemented the same way but less tested. F1 packing follows
// Natrinicle/remote_codes notes and is EXPERIMENTAL until tried on a real F1.
//
// File = header | frames (LED bit-planes + 1600 bytes audio) | tail padding

export interface Profile {
  id: number;
  label: string;
  rows: number; // angle steps per turn
  cols: number; // LEDs per arm
  bits: number; // bit planes per colour
  flat: boolean; // flat disc (polar mapping) vs cylinder (panorama)
}

export const PROFILES: Profile[] = [
  { id: 7, label: 'Mini fan, 48 LEDs (F-Mini11 / MINI12)', rows: 300, cols: 48, bits: 5, flat: true },
  { id: 1, label: '116 LEDs (5D HOLO F1, many 42 cm fans)', rows: 520, cols: 116, bits: 6, flat: true },
  { id: 4, label: '80 LEDs flat', rows: 360, cols: 80, bits: 5, flat: true },
  { id: 9, label: '96 LEDs flat', rows: 360, cols: 96, bits: 5, flat: true },
  { id: 11, label: '133 LEDs flat', rows: 520, cols: 133, bits: 6, flat: true },
  { id: 2, label: '144 LEDs flat', rows: 520, cols: 144, bits: 6, flat: true },
  { id: 10, label: '171 LEDs flat', rows: 450, cols: 171, bits: 6, flat: true },
  { id: 3, label: '200 LEDs flat', rows: 520, cols: 200, bits: 6, flat: true },
  { id: 5, label: 'Cylinder, 80 LEDs (verified)', rows: 520, cols: 80, bits: 6, flat: false },
  { id: 6, label: 'Cylinder, 144 LEDs', rows: 520, cols: 144, bits: 6, flat: false },
  { id: 8, label: 'Cylinder, 200 LEDs', rows: 520, cols: 200, bits: 6, flat: false },
];

export const FPS = 20;
const AUDIO_BYTES = 1600;
const LEGACY_TAIL = 100_000;
const F1_PAD = 28_800;
export const F1_MAX_FRAMES = 20;

const GAMMA = hex(
  '0000000000000000000000000000000000000000000000000000000000000001' +
    '0101010101010101010101020202020202020203030303030304040404040405' +
    '05050606060707080809090a0a0b0c0c0d0d0e0e0f1011111213141516171819' +
    '1a1b1c1d1d1e1f2021222324252628292b2c2d2f31333537383a3b3d3e3f4042' +
    '4446484a4d4f515355585a5d606265676a6c6f7275787b7e8285888c8f92969a' +
    '9da0a4a7aaadb0b4b7babcbec0c2c4c6c8caccced0d2d3d5d7d8d9dadbdcdee0' +
    'e1e2e3e4e5e6e7e8e9eaebecedeeefeff0f0f1f2f2f3f4f4f5f6f6f7f8f8f9f9' +
    'f9fafafafbfbfbfbfcfcfcfcfdfdfdfdfdfdfefefefefefeffffffffffffffff',
);
const OFFSET = hex(
  '00c0c101c30302c2c60607c705c5c404cc0c0dcd0fcfce0e0acacb0bc90908c8' +
    'd81819d91bdbda1a1ededf1fdd1d1cdc14d4d515d71716d6d21213d311d1d010' +
    'f03031f133f3f23236f6f737f53534f43cfcfd3dff3f3efefa3a3bfb39f9f838' +
    '28e8e929eb2b2aeaee2e2fef2dedec2ce42425e527e7e62622e2e323e12120e0' +
    'a06061a163a3a26266a6a767a56564a46cacad6daf6f6eaeaa6a6bab69a9a868' +
    '78b8b979bb7b7ababe7e7fbf7dbdbc7cb47475b577b7b67672b2b373b17170b0' +
    '509091519353529296565797559594549c5c5d9d5f9f9e5e5a9a9b5b99595898' +
    '884849894b8b8a4a4e8e8f4f8d4d4c8c44848545874746868242438341818040',
);

function hex(s: string) {
  const b = new Uint8Array(s.length / 2);
  for (let i = 0; i < b.length; i++) b[i] = parseInt(s.substr(i * 2, 2), 16);
  return b;
}

export function getProfile(id: number): Profile {
  const p = PROFILES.find((x) => x.id === id);
  if (!p) throw new Error(`Unknown profile ${id}`);
  return p;
}

/** Profile ids above 9 share the header digit '1' (as in the vendor tool). */
function typeByte(id: number) {
  return id <= 9 ? 0x30 + id : 0x31;
}

/** "EE" + type + 2 random bytes, then a XOR chain whose length comes from those bytes. */
export function makeHeader(profileId: number, r2: number, r3: number): Uint8Array {
  const t = typeByte(profileId);
  const n = (OFFSET[t ^ r2 ^ r3] + 1) * 4;
  const h = new Uint8Array(n);
  h.set([0xee, t, r2, r3]);
  for (let i = 4; i < n; i++) h[i] = h[i - 1] ^ OFFSET[i % 255];
  return h;
}

/** Header with the 812-byte length the F1 firmware ships with (OFFSET value 202). */
export function makeF1Header(profileId: number): Uint8Array {
  const t = typeByte(profileId);
  const x = OFFSET.indexOf(202);
  return makeHeader(profileId, 0, x ^ t);
}

export function frameBytes(p: Profile) {
  return p.rows * Math.ceil((p.cols * 3) / 8) * p.bits;
}

/** For every (angle, LED): index of the source pixel in a W x H image, or -1. Mirrors 5DDisplayer. */
export function pixelMap(p: Profile, W: number, H: number): Int32Array {
  const out = new Int32Array(p.rows * p.cols);
  let k = 0;
  if (!p.flat) {
    const h = Math.floor(W / 3);
    const x0 = 1;
    const y0 = Math.floor((H - h) / 2) + 1;
    const sr = W / p.rows;
    const sc = h / p.cols;
    for (let r = 0; r < p.rows; r++) {
      const px = Math.floor(r * sr) + x0;
      for (let c = 0; c < p.cols; c++) {
        const py = Math.floor(c * sc) + y0 + 1;
        const ok = px > 0 && px < W && py > 0 && py < W && py - 1 < H;
        out[k++] = ok ? (py - 1) * W + px - 1 : -1;
      }
    }
  } else {
    const cx = Math.floor(W / 2);
    const cy = cx;
    const step = 360 / p.rows;
    const r0 = (W - 4) / 2;
    const dr = r0 / p.cols;
    let ang = 0;
    for (let r = 0; r < p.rows; r++) {
      const co = Math.cos((ang * 3.14159265358979) / 180);
      const si = Math.sin((ang * 3.14159265358979) / 180);
      let rad = r0;
      for (let c = 0; c < p.cols; c++) {
        const px = Math.trunc(rad * co + cx);
        const py = Math.trunc(cy - rad * si);
        rad -= dr;
        const ok = px > 0 && px < W && py > 0 && py < H;
        out[k++] = ok ? (py - 1) * W + px - 1 : -1;
      }
      ang += step;
    }
  }
  return out;
}

/** Encode one frame from RGBA pixels (as from a canvas or jpeg-js). */
export function encodeFrame(p: Profile, map: Int32Array, rgba: Uint8Array | Uint8ClampedArray): Uint8Array {
  const rl = p.cols * 3;
  const pad = (8 - (rl % 8)) % 8;
  const nbytes = (pad + rl) / 8;
  const out = new Uint8Array(frameBytes(p));
  const row = new Uint8Array(rl);
  let o = 0;
  for (let r = 0; r < p.rows; r++) {
    for (let c = 0; c < p.cols; c++) {
      const src = map[r * p.cols + c];
      const j = c * 3;
      if (src < 0) {
        row[j] = row[j + 1] = row[j + 2] = 0;
      } else {
        const s = src * 4;
        row[j] = GAMMA[rgba[s + 2]]; // B
        row[j + 1] = GAMMA[rgba[s + 1]]; // G
        row[j + 2] = GAMMA[rgba[s]]; // R
      }
    }
    for (let plane = 0; plane < p.bits; plane++) {
      const mask = 0x80 >> plane;
      // bit position `pad` is where the first LED byte's bit goes (zero bits lead).
      for (let i = 0; i < rl; i++) {
        if (row[i] & mask) {
          const bit = pad + i;
          out[o + (bit >> 3)] |= 0x80 >> (bit & 7);
        }
      }
      o += nbytes;
    }
  }
  return out;
}

export interface EncodeOptions {
  profileId: number;
  /** 'legacy' = random header + 100 kB zero tail (5DDisplayer); 'f1' = 812-byte header, pad to 28,800, max 20 frames. */
  packing?: 'legacy' | 'f1';
}

/**
 * Streaming writer: add frames one at a time (only the small encoded frames are
 * kept), then finish() returns the complete .bin file.
 */
export class BinWriter {
  readonly profile: Profile;
  readonly packing: 'legacy' | 'f1';
  private map: Int32Array;
  private frames: Uint8Array[] = [];
  private prevSrc: Uint8Array | Uint8ClampedArray | null = null;

  constructor(opts: EncodeOptions, readonly width: number, readonly height: number) {
    this.profile = getProfile(opts.profileId);
    this.packing = opts.packing ?? 'legacy';
    this.map = pixelMap(this.profile, width, height);
  }

  get maxFrames() {
    return this.packing === 'f1' ? F1_MAX_FRAMES : Infinity;
  }

  get count() {
    return this.frames.length;
  }

  get full() {
    return this.frames.length >= this.maxFrames;
  }

  /** RGBA pixels, width x height. Returns false once the frame limit is reached. */
  add(rgba: Uint8Array | Uint8ClampedArray): boolean {
    if (this.full) return false;
    if (rgba.length !== this.width * this.height * 4) throw new Error('Frame size does not match');
    const enc = rgba === this.prevSrc ? this.frames[this.frames.length - 1] : encodeFrame(this.profile, this.map, rgba);
    this.frames.push(enc);
    this.prevSrc = rgba;
    return true;
  }

  finish(): Uint8Array {
    if (!this.frames.length) throw new Error('No frames to encode');
    const p = this.profile;
    const header =
      this.packing === 'f1'
        ? makeF1Header(p.id)
        : makeHeader(p.id, Math.floor(Math.random() * 255), Math.floor(Math.random() * 255));
    const fb = frameBytes(p) + AUDIO_BYTES;
    const body = header.length + fb * this.frames.length;
    const total = this.packing === 'f1' ? Math.ceil(body / F1_PAD) * F1_PAD : body + LEGACY_TAIL;
    const out = new Uint8Array(total); // zero-filled: audio slots and padding stay silent/blank
    out.set(header, 0);
    let o = header.length;
    for (const f of this.frames) {
      out.set(f, o);
      o += fb;
    }
    return out;
  }
}

/**
 * Encode frames of size W x H (RGBA). For flat fans W must equal H (square image).
 * Returns the complete .bin file.
 */
export function encodeBin(frames: Array<Uint8Array | Uint8ClampedArray>, W: number, H: number, opts: EncodeOptions): Uint8Array {
  const w = new BinWriter(opts, W, H);
  for (const f of frames) if (!w.add(f)) break;
  return w.finish();
}

/** Square working size for flat fans: enough pixels for the LED grid, small enough to be fast. */
export function workingSize(p: Profile): number {
  return Math.max(192, Math.min(480, p.cols * 4));
}

/** The working image size the encoder samples from. */
export function sourceSize(p: Profile): { width: number; height: number } {
  return p.flat ? { width: 672, height: 672 } : { width: p.rows * 3, height: p.rows };
}
