// "5D HOLO" F1 family (e.g. MISSYOU MS4 F1): SSID "5D_xxxx", HTTP JSON on port 80.
// Sources: Natrinicle/remote_codes (Network/Displays/5D_HOLO/F1, tested on hardware)
//          and nmz787/missyou_3d_hologram_pov (HTTP endpoints recovered from the app).
//
// Rules learned the hard way by those projects:
//   - call GET /ctrl/session before every list / play / upload (sessions expire)
//   - file names travel as hex of their bytes ("30koi.bin" -> "33306b6f692e62696e")
//   - never overwrite the file that is playing (error 8 deletes it); upload under a new name
//   - no "next" or "resume" endpoint is known

import { ascii, decodeName, fromHex, toHex } from './bytes';
import { httpRequest, multipart } from './http';
import { TcpTransport } from './transport';
import { Capabilities, FanDriver, FanFile, FanProtocolError, FanStatus, NO_CAPS, UnsupportedError, UploadProgress } from './types';

export const F1_HOST = '192.168.4.1';
export const F1_PORT = 80;

const UPLOAD_ERRORS: Record<number, string> = {
  1: 'no active session',
  2: 'no file name',
  3: 'no multipart boundary',
  5: 'missing file name or content type',
  6: 'fan could not create the file',
  7: 'file arrived truncated',
  8: 'file too large, or overwrite failed (the old copy is gone)',
};

export interface F1Options {
  port?: number;
  timeoutMs?: number;
}

export class F1HttpDriver implements FanDriver {
  readonly family = 'f1http' as const;
  readonly caps: Capabilities = {
    ...NO_CAPS,
    listFiles: true,
    playFile: true,
    pause: true,
    previous: true,
    loop: true,
    power: true,
    upload: true,
    delete: true,
  };
  private readonly port: number;
  private readonly timeoutMs: number;

  constructor(private transport: TcpTransport, readonly host = F1_HOST, opts: F1Options = {}) {
    this.port = opts.port ?? F1_PORT;
    this.timeoutMs = opts.timeoutMs ?? 6000;
  }

  /** GET a JSON endpoint and require {"code":0}. */
  private async get<T = any>(path: string): Promise<T> {
    const res = await httpRequest(this.transport, this.host, this.port, { path, timeoutMs: this.timeoutMs });
    if (res.status !== 200) throw new FanProtocolError(`${path} -> HTTP ${res.status}`);
    let j: any;
    try {
      j = res.json();
    } catch {
      throw new FanProtocolError(`${path} -> not JSON: ${res.text().slice(0, 80)}`);
    }
    if (j.code !== 0) throw new FanProtocolError(`${path} -> code ${j.code} ${j.desc ?? ''}`.trim());
    return j;
  }

  private session() {
    return this.get('/ctrl/session');
  }

  async info(): Promise<{ model?: string; sw?: string }> {
    return this.get('/info');
  }

  async status(): Promise<FanStatus> {
    await this.session();
    const list = await this.get<{ files: string[] }>('/DCIM');
    if (!Array.isArray(list.files)) throw new FanProtocolError('/DCIM reply has no file list');
    const files: FanFile[] = list.files.map((h, i) => ({ index: i, name: hexName(h) }));
    let playingName: string | null = null;
    let isPlaying: boolean | null = null;
    try {
      const p = await this.get<{ current?: string; state?: string }>('/ctrl/play?action=status');
      if (p.current) playingName = /^[0-9a-f]+$/i.test(p.current) ? hexName(p.current) : p.current;
      if (p.state) isPlaying = p.state === 'ing';
    } catch {
      // Status is optional; the list alone is still useful.
    }
    const idx = playingName ? files.findIndex((f) => f.name.toLowerCase() === playingName!.toLowerCase()) : -1;
    return { files, playingIndex: idx >= 0 ? idx : null, playingName, isPlaying };
  }

  async play(file: FanFile | number) {
    if (typeof file === 'number') throw new UnsupportedError(this.family, 'play by number');
    await this.session();
    await this.get(`/DCIM/${toHex(ascii(file.name))}?act=play`);
  }
  async pause() {
    await this.session();
    await this.get('/ctrl/play?action=pause');
  }
  async resume() { throw new UnsupportedError(this.family, 'resume'); }
  async next() { throw new UnsupportedError(this.family, 'next'); }
  async previous() {
    await this.session();
    await this.get('/ctrl/play?action=previous');
  }
  async loop(mode: 'one' | 'all') {
    await this.session();
    await this.get(`/ctrl/set?loop=${mode}`);
  }
  async power(on: boolean) {
    await this.session();
    await this.get(`/ctrl/set?switcher=${on ? 'on' : 'off'}`);
  }
  async brightness() { throw new UnsupportedError(this.family, 'brightness'); }

  async delete(file: FanFile) {
    await this.session();
    await this.get(`/DCIM/${toHex(ascii(file.name))}?act=rm`);
  }

  async upload(name: string, data: Uint8Array, onProgress?: UploadProgress) {
    const st = await this.status();
    if (st.playingName && st.playingName.toLowerCase() === name.toLowerCase()) {
      throw new FanProtocolError(`"${name}" is playing right now. Upload it under a different name.`);
    }
    if (st.files?.some((f) => f.name.toLowerCase() === name.toLowerCase())) {
      throw new FanProtocolError(`"${name}" already exists on the fan. Delete it first or pick another name.`);
    }
    const hexNameStr = toHex(ascii(name));
    const { body, contentType } = multipart([
      { name: 'name', value: hexNameStr },
      { name: 'file', filename: hexNameStr, data, type: 'application/octet-stream' },
    ]);
    await this.session();
    const res = await httpRequest(this.transport, this.host, this.port, {
      method: 'POST',
      path: '/DCIM/upload',
      body,
      headers: { 'Content-Type': contentType, 'Cache-Control': 'no-cache' },
      timeoutMs: Math.max(this.timeoutMs, 60000),
      onBodyProgress: (s, t) => onProgress?.(Math.round((s / t) * data.length), data.length),
    });
    let j: any = {};
    try {
      j = res.json();
    } catch {
      throw new FanProtocolError(`Upload reply was not JSON (HTTP ${res.status})`);
    }
    if (j.code !== 0) throw new FanProtocolError(`Upload failed: ${UPLOAD_ERRORS[j.code] ?? `code ${j.code}`}`);
  }

  close() {}
}

function hexName(h: string): string {
  try {
    return decodeName(fromHex(h));
  } catch {
    return h;
  }
}
