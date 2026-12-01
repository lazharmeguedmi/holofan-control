// MISSYOU S-series (F45/F52/F56/F65/F80/F100).
// Source: MISSYOU's own manual, appendix "Third-Party Control" V1.1 (p.51).
//   - enable "third-party control" in the official app/PC tool, then power-cycle the fan
//   - TCP port 50200; fan hotspot IP 10.10.10.1 (or its LAN IP)
//   - one 3-byte instruction per TCP packet, no replies documented
// Not documented: file list, upload, delete. Those stay disabled.

import { sleep } from './bytes';
import { TcpSocket, TcpTransport } from './transport';
import { Capabilities, FanDriver, FanFile, FanStatus, NO_CAPS, UnsupportedError } from './types';

export const SSERIES_HOST = '10.10.10.1';
export const SSERIES_PORT = 50200;

export const SSERIES_CMD = {
  powerOn: [0x5b, 0x01, 0x00],
  powerOff: [0x5b, 0x02, 0x00],
  pause: [0x5b, 0x03, 0x00],
  resume: [0x5b, 0x04, 0x00],
  loopCurrent: [0x5b, 0x05, 0x00],
  playIndex: (n: number) => [0x5b, 0x06, n & 0xff],
  previous: [0x5b, 0x07, 0x00],
  next: [0x5b, 0x08, 0x00],
  brightnessUp: [0x5b, 0x09, 0x00],
  brightnessDown: [0x5b, 0x0a, 0x00],
} as const;

export interface SSeriesOptions {
  port?: number;
  /** Gap between commands so each lands in its own TCP packet. */
  gapMs?: number;
}

export class SSeriesDriver implements FanDriver {
  readonly family = 'sseries' as const;
  readonly caps: Capabilities = {
    ...NO_CAPS,
    playByNumber: true,
    pause: true,
    resume: true,
    next: true,
    previous: true,
    loop: true,
    power: true,
    brightness: true,
  };
  private sock: TcpSocket | null = null;
  private last = 0;
  private readonly port: number;
  private readonly gapMs: number;

  constructor(private transport: TcpTransport, readonly host = SSERIES_HOST, opts: SSeriesOptions = {}) {
    this.port = opts.port ?? SSERIES_PORT;
    this.gapMs = opts.gapMs ?? 250;
  }

  private async send(bytes: readonly number[]) {
    if (!this.sock) {
      this.sock = await this.transport.connect(this.host, this.port, 4000);
      this.sock.onClose(() => (this.sock = null));
    }
    const wait = this.last + this.gapMs - Date.now();
    if (wait > 0) await sleep(wait);
    await this.sock.write(Uint8Array.from(bytes));
    this.last = Date.now();
  }

  async status(): Promise<FanStatus> {
    // The protocol has no status reply. Connecting proves the fan is there.
    if (!this.sock) {
      this.sock = await this.transport.connect(this.host, this.port, 4000);
      this.sock.onClose(() => (this.sock = null));
    }
    return { files: null, playingIndex: null, playingName: null, isPlaying: null };
  }

  play(file: FanFile | number) {
    const n = typeof file === 'number' ? file : file.index;
    if (n < 0 || n > 255) throw new RangeError('File number must be 0-255');
    return this.send(SSERIES_CMD.playIndex(n));
  }
  pause() { return this.send(SSERIES_CMD.pause); }
  resume() { return this.send(SSERIES_CMD.resume); }
  next() { return this.send(SSERIES_CMD.next); }
  previous() { return this.send(SSERIES_CMD.previous); }
  async loop(mode: 'one' | 'all') {
    // Only "loop the current file" is documented. "all" = cancel by resuming normal play.
    if (mode === 'one') return this.send(SSERIES_CMD.loopCurrent);
    throw new UnsupportedError(this.family, 'loop all');
  }
  power(on: boolean) { return this.send(on ? SSERIES_CMD.powerOn : SSERIES_CMD.powerOff); }
  brightness(dir: 'up' | 'down') {
    return this.send(dir === 'up' ? SSERIES_CMD.brightnessUp : SSERIES_CMD.brightnessDown);
  }
  async upload(): Promise<void> { throw new UnsupportedError(this.family, 'upload'); }
  async delete(): Promise<void> { throw new UnsupportedError(this.family, 'delete'); }
  close() {
    this.sock?.close();
    this.sock = null;
  }
}
