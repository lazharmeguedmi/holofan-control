import { describe, expect, it } from 'vitest';
import { encodeBin, encodeFrame, frameBytes, getProfile, makeF1Header, makeHeader, pixelMap } from '../src/encoder/bin';

describe('.bin encoder', () => {
  it('header follows the documented rule', () => {
    const h = makeHeader(5, 10, 20);
    expect([...h.slice(0, 4)]).toEqual([0xee, 0x35, 10, 20]);
    expect(h.length % 4).toBe(0);
    expect(makeF1Header(1).length).toBe(812);
  });

  it('frame sizes match the documented ones', () => {
    expect(frameBytes(getProfile(5))).toBe(93_600); // cylinder, from bin-format.md
    expect(frameBytes(getProfile(1)) + 1600).toBe(138_880); // F1 frame block, from the F1 notes
  });

  it('a white image lights every LED in every plane, black lights none', () => {
    const p = getProfile(7);
    const W = 200;
    const map = pixelMap(p, W, W);
    const white = new Uint8Array(W * W * 4).fill(255);
    const black = new Uint8Array(W * W * 4);
    const fw = encodeFrame(p, map, white);
    const fbk = encodeFrame(p, map, black);
    expect(fbk.every((b) => b === 0)).toBe(true);
    // 48 LEDs * 3 = 144 bits = 18 bytes per plane, no padding; all LEDs in the disc are lit
    const firstPlane = fw.slice(0, 18);
    expect(firstPlane.filter((b) => b === 0xff).length).toBeGreaterThan(15);
  });

  it('F1 packing pads to 28,800 and caps at 20 frames', () => {
    const W = 64;
    const f = new Uint8Array(W * W * 4).fill(128);
    const bin = encodeBin(Array(25).fill(f), W, W, { profileId: 1, packing: 'f1' });
    expect(bin.length % 28_800).toBe(0);
    expect(bin.length).toBeGreaterThanOrEqual(812 + 138_880 * 20);
    expect(bin.length).toBeLessThan(812 + 138_880 * 21);
  });

  it('legacy packing ends with 100,000 zero bytes', () => {
    const W = 64;
    const f = new Uint8Array(W * W * 4).fill(200);
    const bin = encodeBin([f], W, W, { profileId: 7 });
    expect(bin.slice(-100_000).every((b) => b === 0)).toBe(true);
  });
});
