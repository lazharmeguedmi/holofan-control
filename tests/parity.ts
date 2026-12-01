/// <reference types="node" />
// Prints the same hashes as the Python reference encoder (see README "Encoder parity").
import { createHash } from 'node:crypto';
import { encodeFrame, getProfile, makeHeader, pixelMap, sourceSize } from '../src/encoder/bin';

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex').slice(0, 16);
for (const id of [5, 7, 1, 10]) {
  const p = getProfile(id);
  const { width: W, height: H } = sourceSize(p);
  const rgba = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      rgba[i] = (x * 7 + y * 3) & 255;
      rgba[i + 1] = (x * x + y) & 255;
      rgba[i + 2] = (x ^ y) & 255;
      rgba[i + 3] = 255;
    }
  const f = encodeFrame(p, pixelMap(p, W, H), rgba);
  console.log(id, sha(makeHeader(id, 10, 20)), sha(f), f.length);
}
