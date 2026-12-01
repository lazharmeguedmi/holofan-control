// A software fan that speaks the same bytes as the real ones (as documented in
// WIFI-PROTOCOL.md). Used by the tests, by `npm run mock-fan` (a fake fan on
// your PC), and by the web demo. It knows nothing about sockets: a transport
// hands it a Connection and feeds it bytes.

import { ascii, concat, decodeName, fromHex, indexOf, latin1, startsWith, toHex } from '../protocols/bytes';
import { CHUNK, TAIL } from '../protocols/legacy';
import { FOOT, HEAD } from '../protocols/circle';
import { DEFAULT_PORTS, Ports } from '../protocols/detect';
import { FamilyId } from '../protocols/types';

export interface SimFile {
  name: string;
  size: number;
}

export interface SimState {
  files: SimFile[];
  playing: number; // 0-based position in files
  isPlaying: boolean;
  loop: 'one' | 'all';
  power: boolean;
  brightness: number; // 0-10
  log: string[];
}

export interface Peer {
  send(b: Uint8Array): void;
  end(): void;
}

export interface Connection {
  onData(b: Uint8Array): void;
  onClose?(): void;
}

export function defaultFiles(): SimFile[] {
  return ['01FISH.BIN', '02LOGO.BIN', '03SPACE.BIN', '04XMAS.BIN'].map((name) => ({ name, size: 512_000 }));
}

export class FanSimulator {
  readonly state: SimState;
  readonly ports: Ports;
  /** Listeners notified after every state change (used by the web demo preview). */
  private listeners = new Set<() => void>();

  constructor(readonly family: FamilyId, ports: Partial<Ports> = {}, files = defaultFiles()) {
    this.ports = { ...DEFAULT_PORTS, ...ports };
    this.state = { files, playing: 0, isPlaying: true, loop: 'all', power: true, brightness: 7, log: [] };
  }

  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private changed(what: string) {
    this.state.log.push(what);
    if (this.state.log.length > 200) this.state.log.shift();
    this.listeners.forEach((f) => f());
  }

  /** Ports this fan listens on. */
  listenPorts(): number[] {
    switch (this.family) {
      case 'sseries': return [this.ports.sseries];
      case 'f1http': return [this.ports.f1http];
      case 'legacy': return [this.ports.legacyControl, this.ports.legacyUpload];
      case 'circle': return [this.ports.circle];
    }
  }

  /** Returns a handler for a new connection, or null = connection refused. */
  accept(port: number, peer: Peer): Connection | null {
    if (this.family === 'sseries' && port === this.ports.sseries) return this.sseries();
    if (this.family === 'f1http' && port === this.ports.f1http) return this.f1(peer);
    if (this.family === 'legacy' && port === this.ports.legacyControl) return this.legacyControl(peer);
    if (this.family === 'legacy' && port === this.ports.legacyUpload) return this.legacyUpload(peer);
    if (this.family === 'circle' && port === this.ports.circle) return this.circle(peer);
    return null;
  }

  // ------------------------------------------------------------ S-series
  private sseries(): Connection {
    return {
      onData: (b) => {
        // Real fans take one instruction per packet; TCP may merge, so parse in 3s.
        for (let i = 0; i + 3 <= b.length; i += 3) {
          if (b[i] !== 0x5b) continue;
          const op = b[i + 1];
          const n = b[i + 2];
          const s = this.state;
          const ops: Record<number, () => string> = {
            0x01: () => ((s.power = true), 'power on'),
            0x02: () => ((s.power = false), 'power off'),
            0x03: () => ((s.isPlaying = false), 'pause'),
            0x04: () => ((s.isPlaying = true), 'resume'),
            0x05: () => ((s.loop = 'one'), 'loop current'),
            0x06: () => (n < s.files.length ? ((s.playing = n), (s.isPlaying = true), `play #${n}`) : `play #${n} (no such file)`),
            0x07: () => ((s.playing = (s.playing + s.files.length - 1) % s.files.length), 'previous'),
            0x08: () => ((s.playing = (s.playing + 1) % s.files.length), 'next'),
            0x09: () => ((s.brightness = Math.min(10, s.brightness + 1)), 'brightness +'),
            0x0a: () => ((s.brightness = Math.max(0, s.brightness - 1)), 'brightness -'),
          };
          if (ops[op]) this.changed(ops[op]());
        }
      },
    };
  }

  // ------------------------------------------------------------ F1 HTTP
  private f1(peer: Peer): Connection {
    let buf: Uint8Array = new Uint8Array(0);
    let done = false;
    let session = true;
    const reply = (obj: unknown, status = 200) => {
      const body = ascii(JSON.stringify(obj));
      peer.send(
        concat(
          ascii(`HTTP/1.1 ${status} OK\r\nContent-Type: application/json\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n`),
          body,
        ),
      );
      peer.end();
      done = true;
    };
    const s = this.state;
    const hexName = (n: string) => toHex(ascii(n));
    return {
      onData: (b) => {
        if (done) return;
        buf = concat(buf, b);
        const he = indexOf(buf, ascii('\r\n\r\n'));
        if (he < 0) return;
        const head = latin1(buf, 0, he).split('\r\n');
        const [method, url] = head[0].split(' ');
        const len = parseInt(head.find((l) => /^content-length:/i.test(l))?.split(':')[1] ?? '0', 10);
        if (buf.length < he + 4 + len) return; // wait for the whole body
        const body = buf.subarray(he + 4, he + 4 + len);
        const [path, query = ''] = url.split('?');
        const q = Object.fromEntries(query.split('&').filter(Boolean).map((kv) => kv.split('=')));

        if (path === '/info') return reply({ code: 0, model: 'F1', sw: '1.1.0-sim' });
        if (path === '/ping') return reply({ code: 0, model: 'F1', sw: '1.1.0-sim', mac: '00:00:00:00:00:00' });
        if (path === '/ctrl/session') {
          session = q.action !== 'quit';
          return reply({ code: 0, desc: 'Session success' });
        }
        if (!session) return reply({ code: 1, desc: 'No active session' });
        if (path === '/DCIM' && method === 'GET') return reply({ code: 0, files: s.files.map((f) => hexName(f.name)) });
        if (path === '/ctrl/play') {
          if (q.action === 'status') {
            const cur = s.files[s.playing];
            return reply({ code: 0, cmd: 'onPlayInfoUpdate', current: cur ? hexName(cur.name) : '', progress: 0, state: s.isPlaying ? 'ing' : 'pause', total: 20 });
          }
          if (q.action === 'pause') { s.isPlaying = false; this.changed('pause'); return reply({ code: 0 }); }
          if (q.action === 'previous') { s.playing = (s.playing + s.files.length - 1) % s.files.length; this.changed('previous'); return reply({ code: 0 }); }
          return reply({ code: 2, desc: 'unknown action' });
        }
        if (path === '/ctrl/get') return reply({ code: 0, data: { brightness: s.brightness, loop: s.loop, switcher: s.power ? 'on' : 'off', ble: 'off' } });
        if (path === '/ctrl/set') {
          if (q.loop) s.loop = q.loop === 'one' ? 'one' : 'all';
          if (q.switcher) s.power = q.switcher === 'on';
          this.changed(`set ${query}`);
          return reply({ code: 0 });
        }
        if (path === '/DCIM/upload' && method === 'POST') {
          const ct = head.find((l) => /^content-type:/i.test(l)) ?? '';
          const bm = /boundary=(.+)$/i.exec(ct);
          if (!bm) return reply({ code: 3, desc: 'no boundary' });
          const parts = splitMultipart(body, bm[1].trim());
          const nameHex = parts.find((p) => p.name === 'name')?.data;
          const file = parts.find((p) => p.name === 'file');
          if (!nameHex) return reply({ code: 2, desc: 'no filename' });
          if (!file) return reply({ code: 5, desc: 'missing file' });
          let name: string;
          try { name = decodeName(fromHex(latin1(nameHex))); } catch { return reply({ code: 6, desc: 'create failed' }); }
          if (s.files.some((f) => f.name.toLowerCase() === name.toLowerCase())) return reply({ code: 8, desc: 'exists' });
          s.files.push({ name, size: file.data.length });
          this.changed(`upload ${name} (${file.data.length} bytes)`);
          return reply({ code: 0, desc: 'download file success' });
        }
        const m = /^\/DCIM\/([0-9a-f]+)$/i.exec(path);
        if (m) {
          const name = decodeName(fromHex(m[1]));
          const i = s.files.findIndex((f) => f.name.toLowerCase() === name.toLowerCase());
          if (i < 0) return reply({ code: 2, desc: 'no filename' });
          if (q.act === 'play') { s.playing = i; s.isPlaying = true; this.changed(`play ${name}`); return reply({ code: 0 }); }
          if (q.act === 'rm') {
            s.files.splice(i, 1);
            if (s.playing >= s.files.length) s.playing = 0;
            this.changed(`delete ${name}`);
            return reply({ code: 0 });
          }
        }
        return reply({ code: 404, desc: 'Nothing matches the given URI' }, 404);
      },
    };
  }

  // ------------------------------------------------------------ Legacy TCP
  legacyStatusFrame(): Uint8Array {
    const s = this.state;
    const list = s.files.map((f, i) => `17${String(i + 1).padStart(2, '0')}01.${f.name}`).join('');
    return concat(ascii(`c30c38adm${list}${String(s.playing + 1).padStart(2, '0')}H50${s.isPlaying ? 1 : 0}`), TAIL);
  }

  private legacyControl(peer: Peer): Connection {
    let text = '';
    const s = this.state;
    return {
      onData: (b) => {
        text += latin1(b);
        for (;;) {
          const t = text.indexOf('a4a8c2e3');
          if (t < 0) return;
          const f = text.slice(0, t);
          text = text.slice(t + 8);
          const m = /c31c(\d\d)ab(?:c|e(\d\d))$/.exec(f);
          if (!m) continue;
          const code = m[1];
          const idx = m[2] ? parseInt(m[2], 10) : -1;
          const pos = idx - 1; // fan indexes are 1-based in this simulator
          switch (code) {
            case '38': peer.send(this.legacyStatusFrame()); break;
            case '32': s.playing = (s.playing + 1) % Math.max(1, s.files.length); this.changed('next'); break;
            case '33': s.playing = (s.playing + s.files.length - 1) % Math.max(1, s.files.length); this.changed('previous'); break;
            case '34': s.isPlaying = false; this.changed('pause'); break;
            case '35': s.isPlaying = true; this.changed('play'); break;
            case '36': s.loop = 'all'; this.changed('loop all'); break;
            case '37': s.loop = 'one'; this.changed('loop single'); break;
            case '40': if (s.files[pos]) { s.playing = pos; s.isPlaying = true; this.changed(`play #${idx}`); } break;
            case '39': if (s.files[pos]) { const [gone] = s.files.splice(pos, 1); if (s.playing >= s.files.length) s.playing = 0; this.changed(`delete ${gone.name}`); } break;
            case '45': s.power = true; this.changed('power on'); break;
            case '89': s.power = false; this.changed('power off'); break;
            case '88': this.changed('FORMAT requested (ignored by simulator)'); break;
          }
        }
      },
    };
  }

  private legacyUpload(peer: Peer): Connection {
    let buf: Uint8Array = new Uint8Array(0);
    let name = '';
    let packets = 0;
    let got = 0;
    let received = 0;
    const ack = (s: string) => peer.send(concat(ascii(s), TAIL));
    return {
      onData: (b) => {
        buf = concat(buf, b);
        for (;;) {
          if (!name) {
            if (!startsWith(buf, ascii('d31d66DF')) || buf.length < 13) return;
            const nlen = buf[8] - 0x3d;
            const total = 13 + nlen + TAIL.length;
            if (buf.length < total) return;
            const size = (buf[9] << 24) | (buf[10] << 16) | (buf[11] << 8) | buf[12];
            name = latin1(buf, 13, 13 + nlen);
            packets = size / CHUNK;
            buf = buf.slice(total);
            ack('d30d66OK');
            continue;
          }
          if (startsWith(buf, ascii('d31d88DEF'))) {
            if (got === packets) {
              this.state.files.push({ name, size: received });
              this.state.files.sort((a, c) => a.name.localeCompare(c.name));
              this.changed(`upload ${name} (${received} bytes)`);
            }
            buf = buf.slice(9 + TAIL.length);
            name = '';
            return;
          }
          if (buf.length < 1460) return;
          if (!startsWith(buf, ascii('d31d88JMP'))) { peer.end(); return; }
          received += CHUNK;
          got++;
          buf = buf.slice(1460);
          if (got === packets || got % 20 === 0) ack(`d30d88DEJ${String(got % 10000).padStart(4, '0')}`);
        }
      },
    };
  }

  // ------------------------------------------------------------ 3D Circle
  circleListFrame(): Uint8Array {
    const parts: Uint8Array[] = [HEAD, Uint8Array.of(0, 0x67, 0x70, 0x69)];
    for (const f of this.state.files) {
      const n = ascii(f.name.replace(/\.bin$/i, ''));
      parts.push(Uint8Array.of(n.length), n);
    }
    parts.push(Uint8Array.of(7, this.state.files.length, 0, 0, 0, 1, 1, 1), FOOT);
    return concat(...parts);
  }

  private circle(peer: Peer): Connection {
    let buf: Uint8Array = new Uint8Array(0);
    const s = this.state;
    return {
      onData: (b) => {
        buf = concat(buf, b);
        for (;;) {
          const h = indexOf(buf, HEAD);
          if (h < 0) return;
          const f = indexOf(buf, FOOT, h + HEAD.length);
          if (f < 0) return;
          const inner = buf.subarray(h + HEAD.length, f);
          buf = buf.slice(f + FOOT.length);
          if (inner.length === 0) { peer.send(this.circleListFrame()); continue; }
          const payload = inner.subarray(3); // skip check3
          const letter = String.fromCharCode(payload[0]);
          const n = s.files.length || 1;
          const acts: Record<string, () => string> = {
            a: () => ((s.power = !s.power), `power ${s.power ? 'on' : 'off'}`),
            c: () => ((s.playing = (s.playing + 1) % n), 'next'),
            d: () => ((s.playing = (s.playing + n - 1) % n), 'previous'),
            e: () => ((s.isPlaying = !s.isPlaying), s.isPlaying ? 'play' : 'pause'),
            g: () => ((s.loop = 'one'), 'loop single'),
            h: () => ((s.loop = 'all'), 'loop all'),
            l: () => ((s.brightness = Math.max(0, s.brightness - 1)), 'brightness -'),
            m: () => ((s.brightness = Math.min(10, s.brightness + 1)), 'brightness +'),
            C: () => `duration ${payload[1]} s`,
          };
          if (acts[letter]) this.changed(acts[letter]());
        }
      },
    };
  }
}

function splitMultipart(body: Uint8Array, boundary: string) {
  const delim = ascii(`--${boundary}`);
  const out: Array<{ name: string; data: Uint8Array }> = [];
  let i = indexOf(body, delim);
  while (i >= 0) {
    const start = i + delim.length;
    if (body[start] === 0x2d && body[start + 1] === 0x2d) break; // closing --
    const next = indexOf(body, delim, start);
    if (next < 0) break;
    const part = body.subarray(start + 2, next - 2); // skip CRLF after delim, CRLF before next
    const he = indexOf(part, ascii('\r\n\r\n'));
    if (he >= 0) {
      const headers = latin1(part, 0, he);
      const nm = /name="([^"]+)"/.exec(headers);
      if (nm) out.push({ name: nm[1], data: part.subarray(he + 4) });
    }
    i = next;
  }
  return out;
}
