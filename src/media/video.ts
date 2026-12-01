// Get pictures and video frames as RGBA pixels, fitted into a black square
// (black = see-through on the fan), on web and on the phone.
//   web:   <video> + <canvas> (exact frames, fast)
//   phone: expo-video-thumbnails grabs a frame per time step, then resize + decode

import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { Platform } from 'react-native';
import jpeg from 'jpeg-js';
import type { SourceImage } from '../anamorphic/render';

export interface PickedMedia {
  uri: string;
  name: string;
  kind: 'image' | 'video';
  durationMs: number | null;
  webFile?: Blob | null;
}

export async function pickMedia(kind: 'image' | 'video'): Promise<PickedMedia | null> {
  const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: [kind === 'image' ? 'images' : 'videos'], quality: 1 });
  if (r.canceled || !r.assets?.length) return null;
  const a = r.assets[0];
  return {
    uri: a.uri,
    name: a.fileName ?? (kind === 'image' ? 'IMAGE.jpg' : 'VIDEO.mp4'),
    kind,
    durationMs: a.duration ?? null,
    webFile: (a as any).file ?? null,
  };
}

// ---------------------------------------------------------------- web helpers
function webCanvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d', { willReadFrequently: true })!] as const;
}

function drawContain(g: CanvasRenderingContext2D, src: CanvasImageSource, sw: number, sh: number, size: number, zoom = 1) {
  g.fillStyle = '#000';
  g.fillRect(0, 0, size, size);
  const k = (Math.min(size / sw, size / sh)) * zoom;
  const w = sw * k, h = sh * k;
  g.drawImage(src, (size - w) / 2, (size - h) / 2, w, h);
}

// ---------------------------------------------------------------- native helpers
async function nativeSquare(uri: string, size: number): Promise<Uint8Array> {
  const ctx = ImageManipulator.manipulate(uri);
  const probe = await ctx.renderAsync();
  const k = Math.min(size / probe.width, size / probe.height);
  const w = Math.max(1, Math.round(probe.width * k));
  const h = Math.max(1, Math.round(probe.height * k));
  ctx.reset();
  const ref = await ctx.resize({ width: w, height: h }).renderAsync();
  const saved = await ref.saveAsync({ format: SaveFormat.JPEG, compress: 0.92, base64: true });
  const img = jpeg.decode(b64(saved.base64!), { useTArray: true, formatAsRGBA: true });
  // Centre it on a black square in JS (exact on every platform).
  const out = new Uint8Array(size * size * 4);
  for (let i = 3; i < out.length; i += 4) out[i] = 255;
  const ox = Math.floor((size - img.width) / 2);
  const oy = Math.floor((size - img.height) / 2);
  const src = img.data as Uint8Array;
  for (let y = 0; y < img.height; y++) {
    const ty = y + oy;
    if (ty < 0 || ty >= size) continue;
    for (let x = 0; x < img.width; x++) {
      const tx = x + ox;
      if (tx < 0 || tx >= size) continue;
      const s = (y * img.width + x) * 4;
      const d = (ty * size + tx) * 4;
      out[d] = src[s];
      out[d + 1] = src[s + 1];
      out[d + 2] = src[s + 2];
    }
  }
  return out;
}

/** A logo / photo, scaled so its longer side is `maxDim`, keeping its shape. */
export async function loadImage(media: PickedMedia, maxDim = 320): Promise<SourceImage> {
  if (Platform.OS === 'web') {
    const url = media.webFile ? URL.createObjectURL(media.webFile) : media.uri;
    const im = new Image();
    im.src = url;
    await im.decode();
    const k = Math.min(1, maxDim / Math.max(im.naturalWidth, im.naturalHeight));
    const w = Math.max(1, Math.round(im.naturalWidth * k));
    const h = Math.max(1, Math.round(im.naturalHeight * k));
    const [, g] = webCanvas(w, h);
    g.drawImage(im, 0, 0, w, h);
    return { width: w, height: h, rgba: g.getImageData(0, 0, w, h).data };
  }
  const ctx = ImageManipulator.manipulate(media.uri);
  const probe = await ctx.renderAsync();
  const k = Math.min(1, maxDim / Math.max(probe.width, probe.height));
  ctx.reset();
  const ref = await ctx.resize({ width: Math.round(probe.width * k), height: Math.round(probe.height * k) }).renderAsync();
  const saved = await ref.saveAsync({ format: SaveFormat.JPEG, compress: 0.95, base64: true });
  const img = jpeg.decode(b64(saved.base64!), { useTArray: true, formatAsRGBA: true });
  return { width: img.width, height: img.height, rgba: img.data as Uint8Array };
}

/** A still picture fitted into a size x size black square. */
export async function stillSquare(media: PickedMedia, size: number): Promise<Uint8Array | Uint8ClampedArray> {
  if (Platform.OS === 'web') {
    const img = await loadImage(media, 2048);
    const [c, g] = webCanvas(img.width, img.height);
    g.putImageData(new ImageData(new Uint8ClampedArray(img.rgba), img.width, img.height), 0, 0);
    const [, g2] = webCanvas(size, size);
    drawContain(g2, c, img.width, img.height, size);
    return g2.getImageData(0, 0, size, size).data;
  }
  return nativeSquare(media.uri, size);
}

export interface VideoFrameOptions {
  size: number;
  maxFrames: number;
  /** Start position in seconds. */
  startSec?: number;
  onFrame: (rgba: Uint8Array | Uint8ClampedArray, index: number) => void;
  onProgress?: (done: number, total: number) => void;
  isCancelled?: () => boolean;
}

/** Extract frames at the fan's 20 fps. Returns how many frames were produced. */
export async function extractVideoFrames(media: PickedMedia, o: VideoFrameOptions): Promise<number> {
  const fps = 20;
  const start = o.startSec ?? 0;
  if (Platform.OS === 'web') {
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    v.src = media.webFile ? URL.createObjectURL(media.webFile) : media.uri;
    await new Promise<void>((res, rej) => {
      v.onloadeddata = () => res();
      v.onerror = () => rej(new Error("This video format can't be read by the browser"));
    });
    const total = Math.max(1, Math.min(o.maxFrames, Math.floor((v.duration - start) * fps)));
    const [, g] = webCanvas(o.size, o.size);
    for (let i = 0; i < total; i++) {
      if (o.isCancelled?.()) return i;
      await new Promise<void>((res) => {
        v.onseeked = () => res();
        v.currentTime = Math.min(v.duration - 0.001, start + i / fps);
      });
      drawContain(g, v, v.videoWidth, v.videoHeight, o.size);
      o.onFrame(g.getImageData(0, 0, o.size, o.size).data, i);
      o.onProgress?.(i + 1, total);
    }
    return total;
  }
  const VT = require('expo-video-thumbnails');
  const durSec = (media.durationMs ?? 10_000) / 1000;
  const total = Math.max(1, Math.min(o.maxFrames, Math.floor((durSec - start) * fps)));
  for (let i = 0; i < total; i++) {
    if (o.isCancelled?.()) return i;
    const th = await VT.getThumbnailAsync(media.uri, { time: Math.round((start + i / fps) * 1000), quality: 0.9 });
    o.onFrame(await nativeSquare(th.uri, o.size), i);
    o.onProgress?.(i + 1, total);
  }
  return total;
}

/** Offer the finished .bin as a download (web only). */
export function downloadBytes(name: string, data: Uint8Array) {
  const blob = new Blob([data as BlobPart], { type: 'application/octet-stream' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

function b64(s: string): Uint8Array {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const lookup = new Uint8Array(256);
  for (let i = 0; i < chars.length; i++) lookup[chars.charCodeAt(i)] = i;
  const clean = s.replace(/[^A-Za-z0-9+/]/g, '');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let o = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const a = lookup[clean.charCodeAt(i)], b = lookup[clean.charCodeAt(i + 1)];
    const c = lookup[clean.charCodeAt(i + 2)], d = lookup[clean.charCodeAt(i + 3)];
    out[o++] = (a << 2) | (b >> 4);
    if (i + 2 < clean.length) out[o++] = ((b & 15) << 4) | (c >> 2);
    if (i + 3 < clean.length) out[o++] = ((c & 3) << 6) | d;
  }
  return out.subarray(0, o);
}
