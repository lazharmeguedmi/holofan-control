// Read picked files and turn images into fan .bin files, on phone and web.

import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { Platform } from 'react-native';
import jpeg from 'jpeg-js';
import { encodeBin, FPS, getProfile, sourceSize } from '../encoder/bin';

export interface PickedBytes {
  name: string;
  data: Uint8Array;
}

async function readUri(uri: string, webFile?: Blob | null): Promise<Uint8Array> {
  if (Platform.OS === 'web') {
    const buf = webFile ? await webFile.arrayBuffer() : await (await fetch(uri)).arrayBuffer();
    return new Uint8Array(buf);
  }
  const { File } = require('expo-file-system');
  return new File(uri).bytes();
}

/** Pick an existing .bin made by the vendor tool or by this app. */
export async function pickBinFile(): Promise<PickedBytes | null> {
  const r = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, type: '*/*' });
  if (r.canceled || !r.assets?.length) return null;
  const a = r.assets[0];
  return { name: a.name, data: await readUri(a.uri, (a as any).file ?? null) };
}

export interface PickedImage {
  uri: string;
  name: string;
}

export async function pickImage(): Promise<PickedImage | null> {
  const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
  if (r.canceled || !r.assets?.length) return null;
  const a = r.assets[0];
  return { uri: a.uri, name: a.fileName ?? 'IMAGE.jpg' };
}

/**
 * Still image -> .bin. The image is squared/resized to the encoder's working size;
 * put the subject on a black background (black = transparent on the fan).
 */
export async function imageToBin(
  uri: string,
  profileId: number,
  opts: { seconds?: number; packing?: 'legacy' | 'f1' } = {},
): Promise<Uint8Array> {
  const p = getProfile(profileId);
  const { width, height } = sourceSize(p);
  const ref = await ImageManipulator.manipulate(uri).resize({ width, height }).renderAsync();
  const saved = await ref.saveAsync({ format: SaveFormat.JPEG, compress: 1, base64: true });
  const raw = base64ToBytes(saved.base64!);
  const img = jpeg.decode(raw, { useTArray: true, formatAsRGBA: true });
  const frames = Math.max(1, Math.round((opts.seconds ?? 1) * FPS));
  const px = img.data as Uint8Array;
  return encodeBin(Array(frames).fill(px), img.width, img.height, { profileId, packing: opts.packing });
}

function base64ToBytes(b64: string): Uint8Array {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const lookup = new Uint8Array(256);
  for (let i = 0; i < chars.length; i++) lookup[chars.charCodeAt(i)] = i;
  const clean = b64.replace(/[^A-Za-z0-9+/]/g, '');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let o = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const a = lookup[clean.charCodeAt(i)];
    const b = lookup[clean.charCodeAt(i + 1)];
    const c = lookup[clean.charCodeAt(i + 2)];
    const d = lookup[clean.charCodeAt(i + 3)];
    out[o++] = (a << 2) | (b >> 4);
    if (i + 2 < clean.length) out[o++] = ((b & 15) << 4) | (c >> 2);
    if (i + 3 < clean.length) out[o++] = ((c & 3) << 6) | d;
  }
  return out.subarray(0, o);
}
