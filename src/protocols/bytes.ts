// Small byte helpers shared by every protocol driver. No platform APIs here.

export function ascii(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
}

/** Bytes -> string, one char per byte (latin-1). Safe for any input. */
export function latin1(b: Uint8Array, start = 0, end = b.length): string {
  let s = '';
  for (let i = start; i < end; i++) s += String.fromCharCode(b[i]);
  return s;
}

export function concat(...parts: Uint8Array[]): Uint8Array {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function indexOf(hay: Uint8Array, needle: Uint8Array, from = 0): number {
  outer: for (let i = Math.max(0, from); i <= hay.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

export function startsWith(b: Uint8Array, prefix: Uint8Array, at = 0): boolean {
  if (b.length - at < prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) if (b[at + i] !== prefix[i]) return false;
  return true;
}

export function toHex(b: Uint8Array): string {
  let s = '';
  for (const x of b) s += x.toString(16).padStart(2, '0');
  return s;
}

export function fromHex(h: string): Uint8Array {
  if (h.length % 2 || /[^0-9a-f]/i.test(h)) throw new Error(`not hex: ${h}`);
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.substr(i * 2, 2), 16);
  return out;
}

/**
 * Fan file names. The fans store FAT 8.3 names and some firmware speaks GBK.
 * We only ever *write* plain ASCII names, so ASCII encoding is exact for uploads.
 * For names coming back from the fan we try a real GBK decoder (web / Node),
 * and fall back to ASCII with '?' for other bytes (Hermes has UTF-8 only).
 */
export function decodeName(b: Uint8Array): string {
  try {
    // eslint-disable-next-line no-undef
    return new TextDecoder('gbk').decode(b);
  } catch {
    let s = '';
    for (const x of b) s += x >= 0x20 && x < 0x7f ? String.fromCharCode(x) : '?';
    return s;
  }
}

export const SAFE_NAME = /^[A-Za-z0-9_-]{1,8}\.bin$/i;

/** Turn any file name into a safe 8.3 ".bin" name, e.g. "My Logo v2.bin" -> "MYLOGOV2.BIN". */
export function safeFanName(input: string): string {
  const base = input.replace(/\.[^.]*$/, '').replace(/[^A-Za-z0-9_-]/g, '').toUpperCase();
  return `${(base || 'CLIP').slice(0, 8)}.BIN`;
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
