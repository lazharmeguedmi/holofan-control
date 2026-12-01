/// <reference types="node" />
// Rough speed check for the anamorphic renderer: npx tsx tests/bench.ts
import { keyImage, renderFrame } from '../src/anamorphic/render';

const W = 300, H = 200;
const rgba = new Uint8Array(W * H * 4).fill(255);
const img = { width: W, height: H, rgba };
const a = keyImage(img, 'none');
for (const size of [192, 464]) {
  const t = Date.now();
  for (let i = 0; i < 20; i++) renderFrame(img, a, size, i / 20, { effect: 'float', viewer: 'level', depth: 0.5, keying: 'none' });
  console.log(`size ${size}: ${((Date.now() - t) / 20).toFixed(1)} ms/frame`);
}
