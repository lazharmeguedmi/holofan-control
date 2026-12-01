import { describe, expect, it } from 'vitest';
import { keyImage, renderFrame, SourceImage } from '../src/anamorphic/render';
import { BinWriter, getProfile } from '../src/encoder/bin';
import { previewFrame, previewMaps } from '../src/media/preview';

function logo(): SourceImage {
  // white square on black, with a red stripe
  const W = 64, H = 64;
  const rgba = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const inside = x > 12 && x < 52 && y > 12 && y < 52;
      rgba[i] = inside ? 255 : 0;
      rgba[i + 1] = inside && !(y > 28 && y < 36) ? 255 : 0;
      rgba[i + 2] = inside && !(y > 28 && y < 36) ? 255 : 0;
      rgba[i + 3] = 255;
    }
  return { width: W, height: H, rgba };
}

const lit = (f: Uint8ClampedArray) => {
  let n = 0;
  for (let i = 0; i < f.length; i += 4) if (f[i] + f[i + 1] + f[i + 2] > 30) n++;
  return n;
};

describe('anamorphic renderer', () => {
  it('keys the black background out', () => {
    const a = keyImage(logo(), 'black');
    expect(a[0]).toBe(0);
    expect(a[32 * 64 + 20]).toBe(1);
  });

  it('draws the object centred, with black around it', () => {
    const img = logo();
    const f = renderFrame(img, keyImage(img, 'black'), 160, 0, { effect: 'float', viewer: 'level', depth: 0.5, keying: 'black' });
    const c = (80 * 160 + 80) * 4;
    expect(f[c]).toBeGreaterThan(150); // centre is lit
    expect(f[0] + f[1] + f[2]).toBe(0); // corner stays black (see-through)
  });

  it('a deeper object shows more body when turned', () => {
    const img = logo();
    const a = keyImage(img, 'black');
    const opts = { effect: 'spin' as const, viewer: 'level' as const, keying: 'black' as const };
    const thin = renderFrame(img, a, 160, 0.2, { ...opts, depth: 0 });
    const deep = renderFrame(img, a, 160, 0.2, { ...opts, depth: 1 });
    expect(lit(deep)).toBeGreaterThan(lit(thin));
  });

  it('pop-out makes the object bigger at mid-loop', () => {
    const img = logo();
    const a = keyImage(img, 'black');
    const o = { effect: 'popout' as const, viewer: 'level' as const, depth: 0.3, keying: 'black' as const };
    expect(lit(renderFrame(img, a, 160, 0.5, o))).toBeGreaterThan(lit(renderFrame(img, a, 160, 0, o)) * 1.5);
  });

  it('feeds the encoder and preview', () => {
    const img = logo();
    const a = keyImage(img, 'black');
    const p = getProfile(7);
    const w = new BinWriter({ profileId: 7 }, 192, 192);
    for (let i = 0; i < 5; i++) w.add(renderFrame(img, a, 192, i / 5, { effect: 'spin', viewer: 'below', depth: 0.5, keying: 'black' }));
    expect(w.finish().length).toBeGreaterThan(5 * 27000);
    const uri = previewFrame(previewMaps(p, 192, 120), renderFrame(img, a, 192, 0, { effect: 'float', viewer: 'level', depth: 0.5, keying: 'black' }), p.bits);
    expect(uri.startsWith('data:image/bmp;base64,Qk')).toBe(true);
  });
});
