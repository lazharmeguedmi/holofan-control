// "Legacy TCP" family: 5D HoLo legacy firmware, MISSYOU F-Mini11, the cylinder model.
// Sources: 192-164-1-1/HoloFan docs/protocol.md + python/holofan.py (MIT, hardware-verified)
//          nmz787/missyou_3d_hologram_pov (verified on a MISSYOU F-Mini11).
//
//   control/status  TCP 5233   ASCII frames ending in "a4a8c2e3"
//   upload          TCP 5499   info frame -> 1460-byte data packets -> end frame
//
// Safety rules carried over from the reference project:
//   - code 88 formats the SD card: it is not in this file on purpose
//   - never resend a delete; indexes shift after a delete
//   - wait a few seconds between uploads

import { ascii, concat, indexOf, latin1, sleep } from './bytes';
import { ByteReader, TcpTransport } from './transport';
import { Capabilities, FanDriver, FanFile, FanProtocolError, FanStatus, NO_CAPS, UploadProgress } from './types';

export const LEGACY_HOST = '192.168.4.1';
export const LEGACY_CONTROL_PORT = 5233;
export const LEGACY_UPLOAD_PORT = 5499;
export const TAIL = ascii('a4a8c2e3');
export const CHUNK = 1440;

export const LEGACY_CODES = {
  next: '32',
  previous: '33',
  pause: '34',
  play: '35',
  loopAll: '36',
  loopSingle: '37',
  heartbeat: '38',
  deleteFile: '39',
  playIndex: '40',
  bleOff: '43',
  bleOn: '44',
  powerOn: '45',
  powerOff: '89',
} as const;
export type LegacyCommand = keyof typeof LEGACY_CODES;

/** e.g. legacyFrame('playIndex', 2) -> "c31c40abe02a4a8c2e3" */
export function legacyFrame(cmd: LegacyCommand, index?: number): Uint8Array {
  const code = LEGACY_CODES[cmd];
  if (index === undefined) return concat(ascii(`c31c${code}abc`), TAIL);
  if (!Number.isInteger(index) || index < 0 || index > 99) throw new RangeError('index must be 0-99');
  return concat(ascii(`c31c${code}abe${String(index).padStart(2, '0')}`), TAIL);
}
const frame = legacyFrame;

const STATUS_RE = /^c30c38...(.*?)(\d\d)H5\d([01])a4a8c2e3/s;
const FILE_RE = /\d\d(\d\d)\d\d\.(.+?\.bin)/gi;

/** Parse the newest complete status frame in `text`, or null. */
export function parseLegacyStatus(text: string): FanStatus | null {
  let from = text.length;
  for (;;) {
    const i = text.lastIndexOf('c30c38', from);
    if (i < 0) return null;
    const m = STATUS_RE.exec(text.slice(i));
    if (m) {
      const files: FanFile[] = [];
      for (const f of m[1].matchAll(FILE_RE)) files.push({ index: parseInt(f[1], 10), name: f[2] });
      const cur = parseInt(m[2], 10);
      return {
        files,
        playingIndex: cur,
        playingName: files.find((f) => f.index === cur)?.name ?? null,
        isPlaying: m[3] === '1',
      };
    }
    if (i === 0) return null;
    from = i - 1;
  }
}

export interface LegacyOptions {
  controlPort?: number;
  uploadPort?: number;
  /** Wait after a command before asking for status (fan applies commands async). */
  commandGapMs?: number;
  statusTimeoutMs?: number;
  /** Delay after a delete before indexes can be trusted again. */
  deleteSettleMs?: number;
  /** Minimum pause between two uploads. */
  uploadCooldownMs?: number;
  ackTimeoutMs?: number;
}

export class LegacyDriver implements FanDriver {
  readonly family = 'legacy' as const;
  readonly caps: Capabilities = {
    ...NO_CAPS,
    listFiles: true,
    playFile: true,
    pause: true,
    resume: true,
    next: true,
    previous: true,
    loop: true,
    power: true,
    upload: true,
    delete: true,
  };
  private o: Required<LegacyOptions>;
  private lastUploadEnd = 0;

  constructor(private transport: TcpTransport, readonly host = LEGACY_HOST, opts: LegacyOptions = {}) {
    this.o = {
      controlPort: LEGACY_CONTROL_PORT,
      uploadPort: LEGACY_UPLOAD_PORT,
      commandGapMs: 1500,
      statusTimeoutMs: 2500,
      deleteSettleMs: 3000,
      uploadCooldownMs: 5000,
      ackTimeoutMs: 6000,
      ...opts,
    };
  }

  /**
   * One control session: heartbeat, optional commands, heartbeat, parse status.
   * A missing status is an error, never an empty list.
   */
  private async control(cmds: Array<[LegacyCommand, number?]> = []): Promise<FanStatus> {
    const sock = await this.transport.connect(this.host, this.o.controlPort, 4000);
    const reader = new ByteReader(sock);
    const readStatus = () =>
      reader.waitFor(() => parseLegacyStatus(latin1(reader.peek())), this.o.statusTimeoutMs);
    try {
      await sock.write(frame('heartbeat'));
      let st = await readStatus();
      for (const [cmd, idx] of cmds) {
        reader.takeAll();
        await sock.write(frame(cmd, idx));
        await sleep(this.o.commandGapMs);
        reader.takeAll();
        await sock.write(frame('heartbeat'));
        st = (await readStatus()) ?? st;
      }
      // Retry with heartbeats only. Commands are never re-sent.
      for (let k = 0; !st && k < 3; k++) {
        await sock.write(frame('heartbeat'));
        st = await readStatus();
      }
      if (!st) throw new FanProtocolError(`No valid status from the fan (port ${this.o.controlPort})`);
      return st;
    } finally {
      reader.dispose();
      sock.close();
    }
  }

  status() { return this.control(); }

  async play(file: FanFile | number) {
    await this.control([['playIndex', typeof file === 'number' ? file : file.index]]);
  }
  async pause() { await this.control([['pause']]); }
  async resume() { await this.control([['play']]); }
  async next() { await this.control([['next']]); }
  async previous() { await this.control([['previous']]); }
  async loop(mode: 'one' | 'all') { await this.control([[mode === 'one' ? 'loopSingle' : 'loopAll']]); }
  async power(on: boolean) { await this.control([[on ? 'powerOn' : 'powerOff']]); }
  async brightness() { throw new FanProtocolError('Brightness is not available on legacy fans'); }

  /** Delete by name using a fresh index, exactly once. */
  async delete(file: FanFile) {
    const st = await this.control();
    const hit = st.files?.find((f) => f.name.toLowerCase() === file.name.toLowerCase());
    if (!hit) return;
    await this.control([['deleteFile', hit.index]]);
    await sleep(this.o.deleteSettleMs);
  }

  async upload(name: string, data: Uint8Array, onProgress?: UploadProgress) {
    const wait = this.lastUploadEnd + this.o.uploadCooldownMs - Date.now();
    if (wait > 0) await sleep(wait);
    const before = await this.control();
    if (before.files?.some((f) => f.name.toLowerCase() === name.toLowerCase())) {
      throw new FanProtocolError(`"${name}" already exists on the fan. Delete it first or pick another name.`);
    }
    try {
      await this.sendFile(name, data, onProgress);
    } catch (e) {
      // An interrupted transfer can leave a partial file behind; remove it.
      try {
        await sleep(1000);
        await this.delete({ index: -1, name });
      } catch {
        /* best effort */
      }
      throw e;
    } finally {
      this.lastUploadEnd = Date.now();
    }
  }

  private async sendFile(name: string, data: Uint8Array, onProgress?: UploadProgress) {
    const nameB = ascii(name);
    const packets = Math.ceil(data.length / CHUNK);
    const padded = packets * CHUNK;
    const sock = await this.transport.connect(this.host, this.o.uploadPort, 6000);
    const reader = new ByteReader(sock);
    const ack = async (prefix: string) => {
      const p = ascii(prefix);
      const got = await reader.waitFor(() => {
        const buf = reader.peek();
        const i = indexOf(buf, p);
        if (i < 0) return null;
        const j = indexOf(buf, TAIL, i + p.length);
        if (j < 0) return null;
        reader.consume(j + TAIL.length);
        return true;
      }, this.o.ackTimeoutMs);
      if (!got) throw new FanProtocolError(`Fan did not acknowledge (${prefix})`);
    };
    try {
      const info = concat(
        ascii('d31d66DF'),
        Uint8Array.of(nameB.length + 0x3d),
        Uint8Array.of((padded >>> 24) & 0xff, (padded >>> 16) & 0xff, (padded >>> 8) & 0xff, padded & 0xff),
        nameB,
        TAIL,
      );
      await sock.write(info);
      await ack('d30d66');
      const head = ascii('d31d88JMP');
      const foot = concat(ascii('000'), TAIL);
      for (let i = 0; i < packets; i++) {
        const body = new Uint8Array(CHUNK);
        body.set(data.subarray(i * CHUNK, Math.min(data.length, (i + 1) * CHUNK)));
        await sock.write(concat(head, body, foot));
        const k = i + 1;
        if (k === packets || k % 20 === 0) {
          await ack('d30d88');
          onProgress?.(Math.min(data.length, k * CHUNK), data.length);
        }
      }
      await sock.write(concat(ascii('d31d88DEF'), TAIL));
      await sleep(500);
    } finally {
      reader.dispose();
      sock.close();
    }
  }

  close() {}
}
