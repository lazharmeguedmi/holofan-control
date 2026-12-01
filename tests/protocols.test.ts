import { afterEach, describe, expect, it } from 'vitest';
import { latin1, safeFanName, toHex } from '../src/protocols/bytes';
import { check3, circleFrame, parseCircleList } from '../src/protocols/circle';
import { createDriver, detectFan, Ports } from '../src/protocols/detect';
import { F1HttpDriver } from '../src/protocols/f1http';
import { LegacyDriver, legacyFrame, parseLegacyStatus } from '../src/protocols/legacy';
import { SSERIES_CMD } from '../src/protocols/sseries';
import { FamilyId } from '../src/protocols/types';
import { FanSimulator } from '../src/sim/simulator';
import { MemoryTransport } from '../src/sim/memoryTransport';
import { nodeTransport, serveSimulator } from '../tools/nodeTransport';

// High ports so the tests never collide with a real service on this PC.
const PORTS: Ports = { sseries: 51200, f1http: 18080, legacyControl: 15233, legacyUpload: 15499, circle: 21320 };
const HOST = '127.0.0.1';
const FAST_LEGACY = { commandGapMs: 50, deleteSettleMs: 50, uploadCooldownMs: 0, statusTimeoutMs: 800 };

let stop: (() => Promise<void>) | null = null;
afterEach(async () => {
  await stop?.();
  stop = null;
});

async function startFan(family: FamilyId) {
  const sim = new FanSimulator(family, PORTS);
  stop = await serveSimulator(sim, HOST);
  return sim;
}

describe('byte formats match the reference documents', () => {
  it('legacy: play file 2 is c31c40abe02a4a8c2e3', () => {
    expect(latin1(legacyFrame('playIndex', 2))).toBe('c31c40abe02a4a8c2e3');
    expect(latin1(legacyFrame('heartbeat'))).toBe('c31c38abca4a8c2e3');
  });

  it('legacy: parses the documented status example', () => {
    const st = parseLegacyStatus('junkc30c38adm170101.CLOCK.bin170201.HELLO.bin02H511a4a8c2e3');
    expect(st).toEqual({
      files: [{ index: 1, name: 'CLOCK.bin' }, { index: 2, name: 'HELLO.bin' }],
      playingIndex: 2,
      playingName: 'HELLO.bin',
      isPlaying: true,
    });
    expect(parseLegacyStatus('c30c38adm170101.CLOCK.bin')).toBeNull(); // incomplete = no status
  });

  it('3D Circle: check bytes match the captured values', () => {
    expect([...check3(1)]).toEqual([0x00, 0x63, 0x63]);
    expect([...check3(2)]).toEqual([0x00, 0x63, 0x64]);
    expect([...check3(5)]).toEqual([0x00, 0x63, 0x67]);
    expect(latin1(circleFrame(new Uint8Array(0)))).toBe('C0EEB7C9BAA3C0EEBDF9E5B7');
  });

  it('3D Circle: list parser skips the status trailer', () => {
    const sim = new FanSimulator('circle');
    expect(parseCircleList(sim.circleListFrame())?.map((f) => f.name)).toEqual(['01FISH', '02LOGO', '03SPACE', '04XMAS']);
  });

  it('S-series: official 3-byte commands', () => {
    expect(SSERIES_CMD.playIndex(3)).toEqual([0x5b, 0x06, 0x03]);
    expect(SSERIES_CMD.brightnessDown).toEqual([0x5b, 0x0a, 0x00]);
  });

  it('F1: names travel as hex', () => {
    expect(toHex(new TextEncoder().encode('30koi.bin'))).toBe('33306b6f692e62696e');
  });

  it('safe 8.3 names', () => {
    expect(safeFanName('My Logo v2.mp4')).toBe('MYLOGOV2.BIN');
    expect(safeFanName('???.bin')).toBe('CLIP.BIN');
  });
});

describe('detection over real TCP', () => {
  for (const family of ['legacy', 'f1http', 'circle', 'sseries'] as FamilyId[]) {
    it(`detects ${family}`, async () => {
      await startFan(family);
      const r = await detectFan(nodeTransport, { host: HOST, ports: PORTS }, 1500);
      expect(r?.family).toBe(family);
    });
  }

  it('returns null when nothing answers', async () => {
    const r = await detectFan(nodeTransport, { host: HOST, ports: PORTS }, 500);
    expect(r).toBeNull();
  });
});

describe('legacy family end to end', () => {
  it('lists, plays, uploads (multi-packet with acks) and deletes', async () => {
    const sim = await startFan('legacy');
    const d = new LegacyDriver(nodeTransport, HOST, { controlPort: PORTS.legacyControl, uploadPort: PORTS.legacyUpload, ...FAST_LEGACY });

    const st = await d.status();
    expect(st.files?.map((f) => f.name)).toEqual(['01FISH.BIN', '02LOGO.BIN', '03SPACE.BIN', '04XMAS.BIN']);

    await d.play(st.files![2]);
    expect(sim.state.playing).toBe(2);
    await d.pause();
    expect(sim.state.isPlaying).toBe(false);
    await d.loop('one');
    expect(sim.state.loop).toBe('one');

    // 50 packets: crosses the every-20-packets ack twice plus the final ack.
    const data = new Uint8Array(1440 * 49 + 100).map((_, i) => i & 0xff);
    const progress: number[] = [];
    await d.upload('NEW.BIN', data, (s) => progress.push(s));
    expect(sim.state.files.some((f) => f.name === 'NEW.BIN')).toBe(true);
    expect(progress.at(-1)).toBe(data.length);

    await expect(d.upload('NEW.BIN', data)).rejects.toThrow(/already exists/);

    await d.delete({ index: -1, name: 'NEW.BIN' });
    expect(sim.state.files.some((f) => f.name === 'NEW.BIN')).toBe(false);
  }, 20000);
});

describe('F1 HTTP family end to end', () => {
  it('lists, plays, uploads multipart and deletes', async () => {
    const sim = await startFan('f1http');
    const d = new F1HttpDriver(nodeTransport, HOST, { port: PORTS.f1http });

    const st = await d.status();
    expect(st.files?.length).toBe(4);
    expect(st.playingName).toBe('01FISH.BIN');

    await d.play(st.files![3]);
    expect(sim.state.playing).toBe(3);
    await d.loop('one');
    expect(sim.state.loop).toBe('one');

    const data = new Uint8Array(300_000).map((_, i) => (i * 7) & 0xff);
    await d.upload('KOI.BIN', data);
    expect(sim.state.files.find((f) => f.name === 'KOI.BIN')?.size).toBe(data.length);

    await expect(d.upload('04XMAS.BIN', data)).rejects.toThrow(/playing right now/);
    await d.delete({ index: 0, name: 'KOI.BIN' });
    expect(sim.state.files.some((f) => f.name === 'KOI.BIN')).toBe(false);
    await expect(d.next()).rejects.toThrow(/don't support/);
  }, 20000);
});

describe('S-series and 3D Circle', () => {
  it('S-series sends one command per packet', async () => {
    const sim = await startFan('sseries');
    const d = createDriver(nodeTransport, 'sseries', HOST, PORTS);
    await d.play(2);
    await d.brightness('down');
    await d.power(false);
    await new Promise((r) => setTimeout(r, 100));
    expect(sim.state.playing).toBe(2);
    expect(sim.state.brightness).toBe(6);
    expect(sim.state.power).toBe(false);
    d.close();
  });

  it('3D Circle keeps a warm connection, lists and sends buttons', async () => {
    const sim = await startFan('circle');
    const d = createDriver(nodeTransport, 'circle', HOST, PORTS);
    const st = await d.status();
    expect(st.files?.length).toBe(4);
    await d.next();
    await d.pause();
    await new Promise((r) => setTimeout(r, 100));
    expect(sim.state.playing).toBe(1);
    expect(sim.state.isPlaying).toBe(false);
    d.close();
  });
});

describe('in-memory transport (web demo)', () => {
  it('drives the simulator without sockets', async () => {
    const sim = new FanSimulator('legacy');
    const t = new MemoryTransport(sim, 1);
    const r = await detectFan(t, { host: 'demo' }, 500);
    expect(r?.family).toBe('legacy');
    const d = new LegacyDriver(t, 'demo', FAST_LEGACY);
    await d.next();
    expect(sim.state.playing).toBe(1);
  });
});
