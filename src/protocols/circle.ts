// "3D Circle" family: SSID "3D_42CM_xxxx", TCP 192.168.4.1:20320.
// Source: Michdo93/hologram-fan-projector (verified against Wireshark captures).
//
//   frame   = HEAD + check3(len(payload)) + payload + FOOT
//   HEAD    = "C0EEB7C9BAA3", FOOT = "C0EEBDF9E5B7" (ASCII)
//   HEAD+FOOT alone = "send me the file list"; the fan also pushes it every ~10 s
//   The fan wants a warm connection: keep it open and poll ~every 1.2 s.
//
// Not known yet: upload, play-by-index, delete. Format ('j') and clear cache ('k')
// are deliberately left out.

import { ascii, concat, decodeName, indexOf, sleep } from './bytes';
import { ByteReader, TcpSocket, TcpTransport } from './transport';
import { Capabilities, FanDriver, FanFile, FanProtocolError, FanStatus, NO_CAPS, UnsupportedError } from './types';

export const CIRCLE_HOST = '192.168.4.1';
export const CIRCLE_PORT = 20320;
export const HEAD = ascii('C0EEB7C9BAA3');
export const FOOT = ascii('C0EEBDF9E5B7');

/** Three check bytes that depend only on the payload length (rebuilt from the vendor binary). */
export function check3(len: number): Uint8Array {
  const q1 = Math.trunc(len / 323);
  const q2 = Math.trunc(len / 17);
  return Uint8Array.of(q1 & 0xff, ((q2 % 19) + 0x63) & 0xff, (((len - q1 * 323) % 17) + 0x62) & 0xff);
}

export function circleFrame(payload: Uint8Array): Uint8Array {
  if (payload.length === 0) return concat(HEAD, FOOT);
  return concat(HEAD, check3(payload.length), payload, FOOT);
}

export const CIRCLE_BUTTONS = {
  powerToggle: 'a',
  next: 'c',
  previous: 'd',
  playPauseToggle: 'e',
  loopSingle: 'g',
  loopAll: 'h',
  brightnessDown: 'l',
  brightnessUp: 'm',
  rotateCW: 'p',
  rotateCCW: 'q',
} as const;

/** Parse a list frame: HEAD 00 'gpi' {len name}* {len trailer-with-zeros} FOOT. */
export function parseCircleList(frame: Uint8Array): FanFile[] | null {
  if (indexOf(frame, HEAD) !== 0) return null;
  const end = indexOf(frame, FOOT, HEAD.length);
  if (end < 0) return null;
  const body = frame.subarray(HEAD.length, end);
  if (!(body[0] === 0 && body[1] === 0x67 && body[2] === 0x70 && body[3] === 0x69)) return null; // \0gpi
  const files: FanFile[] = [];
  let i = 4;
  while (i < body.length) {
    const n = body[i];
    if (n === 0 || i + 1 + n > body.length) break;
    const chunk = body.subarray(i + 1, i + 1 + n);
    i += 1 + n;
    if (chunk.includes(0)) continue; // status trailer, not a name
    files.push({ index: files.length, name: decodeName(chunk) });
  }
  return files;
}

export interface CircleOptions {
  port?: number;
  keepAliveMs?: number;
}

export class CircleDriver implements FanDriver {
  readonly family = 'circle' as const;
  readonly caps: Capabilities = {
    ...NO_CAPS,
    listFiles: true,
    playPauseToggle: true,
    pause: true,
    resume: true,
    next: true,
    previous: true,
    loop: true,
    power: true,
    powerToggle: true,
    brightness: true,
  };
  private sock: TcpSocket | null = null;
  private reader: ByteReader | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private files: FanFile[] | null = null;
  private readonly port: number;
  private readonly keepAliveMs: number;

  constructor(private transport: TcpTransport, readonly host = CIRCLE_HOST, opts: CircleOptions = {}) {
    this.port = opts.port ?? CIRCLE_PORT;
    this.keepAliveMs = opts.keepAliveMs ?? 1200;
  }

  private async ensure() {
    if (this.sock) return;
    const sock = await this.transport.connect(this.host, this.port, 4000);
    this.sock = sock;
    this.reader = new ByteReader(sock);
    sock.onClose(() => this.drop());
    this.timer = setInterval(() => {
      this.sock?.write(circleFrame(new Uint8Array(0))).catch(() => this.drop());
      this.drain();
    }, this.keepAliveMs);
    await sock.write(circleFrame(new Uint8Array(0)));
  }

  private drop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.reader?.dispose();
    this.reader = null;
    this.sock?.close();
    this.sock = null;
  }

  /** Pull complete frames out of the buffer and remember the newest list. */
  private drain() {
    const r = this.reader;
    if (!r) return;
    for (;;) {
      const buf = r.peek();
      const h = indexOf(buf, HEAD);
      if (h < 0) return;
      const f = indexOf(buf, FOOT, h + HEAD.length);
      if (f < 0) return;
      const list = parseCircleList(buf.subarray(h, f + FOOT.length));
      if (list) this.files = list;
      r.consume(f + FOOT.length);
    }
  }

  async status(): Promise<FanStatus> {
    await this.ensure();
    const r = this.reader!;
    this.files = null;
    await this.sock!.write(circleFrame(new Uint8Array(0)));
    const files = await r.waitFor(() => {
      this.drain();
      return this.files;
    }, 3000);
    if (!files) throw new FanProtocolError('3D Circle fan did not send its file list');
    return { files, playingIndex: null, playingName: null, isPlaying: null };
  }

  private async button(letter: string) {
    await this.ensure();
    await this.sock!.write(circleFrame(ascii(letter)));
    await sleep(150);
  }

  async play(): Promise<void> { throw new UnsupportedError(this.family, 'play a chosen file'); }
  pause() { return this.button(CIRCLE_BUTTONS.playPauseToggle); }
  resume() { return this.button(CIRCLE_BUTTONS.playPauseToggle); }
  next() { return this.button(CIRCLE_BUTTONS.next); }
  previous() { return this.button(CIRCLE_BUTTONS.previous); }
  loop(mode: 'one' | 'all') { return this.button(mode === 'one' ? CIRCLE_BUTTONS.loopSingle : CIRCLE_BUTTONS.loopAll); }
  power() { return this.button(CIRCLE_BUTTONS.powerToggle); }
  brightness(dir: 'up' | 'down') {
    return this.button(dir === 'up' ? CIRCLE_BUTTONS.brightnessUp : CIRCLE_BUTTONS.brightnessDown);
  }
  /** Seconds each video shows before moving on (5-30). */
  async setDuration(seconds: number) {
    await this.ensure();
    const s = Math.max(5, Math.min(30, Math.round(seconds)));
    await this.sock!.write(circleFrame(Uint8Array.of(0x43, s))); // 'C' + n
  }
  async upload(): Promise<void> { throw new UnsupportedError(this.family, 'upload'); }
  async delete(): Promise<void> { throw new UnsupportedError(this.family, 'delete'); }
  close() { this.drop(); }
}
