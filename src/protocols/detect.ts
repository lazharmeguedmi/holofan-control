// Figure out which family the connected fan belongs to by probing every
// known port at once. Each probe is read-only (status / info requests only).

import { latin1, indexOf } from './bytes';
import { CircleDriver, CIRCLE_HOST, CIRCLE_PORT, circleFrame, HEAD } from './circle';
import { F1HttpDriver, F1_HOST, F1_PORT } from './f1http';
import { httpRequest } from './http';
import { LegacyDriver, LEGACY_CONTROL_PORT, LEGACY_HOST, LEGACY_UPLOAD_PORT, legacyFrame, parseLegacyStatus } from './legacy';
import { SSeriesDriver, SSERIES_HOST, SSERIES_PORT } from './sseries';
import { ByteReader, TcpTransport } from './transport';
import { FamilyId, FanDriver } from './types';

export interface Ports {
  sseries: number;
  f1http: number;
  legacyControl: number;
  legacyUpload: number;
  circle: number;
}

export const DEFAULT_PORTS: Ports = {
  sseries: SSERIES_PORT,
  f1http: F1_PORT,
  legacyControl: LEGACY_CONTROL_PORT,
  legacyUpload: LEGACY_UPLOAD_PORT,
  circle: CIRCLE_PORT,
};

const DEFAULT_HOSTS: Record<FamilyId, string> = {
  sseries: SSERIES_HOST,
  f1http: F1_HOST,
  legacy: LEGACY_HOST,
  circle: CIRCLE_HOST,
};

export interface Target {
  /** Override the address for every family (fan on a router, or a mock fan on a PC). */
  host?: string;
  ports?: Partial<Ports>;
}

export interface DetectResult {
  family: FamilyId;
  host: string;
  detail: string;
}

/** Order matters when more than one answers: most specific first. */
const ORDER: FamilyId[] = ['f1http', 'legacy', 'circle', 'sseries'];

export async function detectFan(transport: TcpTransport, target: Target = {}, timeoutMs = 3000): Promise<DetectResult | null> {
  const ports = { ...DEFAULT_PORTS, ...target.ports };
  const hostOf = (f: FamilyId) => target.host ?? DEFAULT_HOSTS[f];

  const probes: Record<FamilyId, () => Promise<string>> = {
    async f1http() {
      const res = await httpRequest(transport, hostOf('f1http'), ports.f1http, { path: '/info', timeoutMs });
      const j = res.json();
      if (j.code !== 0) throw new Error('not F1');
      return [j.model, j.sw].filter(Boolean).join(' ') || 'HTTP fan';
    },
    async legacy() {
      const sock = await transport.connect(hostOf('legacy'), ports.legacyControl, timeoutMs);
      const r = new ByteReader(sock);
      try {
        await sock.write(legacyFrame('heartbeat'));
        const st = await r.waitFor(() => parseLegacyStatus(latin1(r.peek())), timeoutMs);
        if (!st) throw new Error('no legacy status');
        return `${st.files?.length ?? 0} files`;
      } finally {
        r.dispose();
        sock.close();
      }
    },
    async circle() {
      const sock = await transport.connect(hostOf('circle'), ports.circle, timeoutMs);
      const r = new ByteReader(sock);
      try {
        await sock.write(circleFrame(new Uint8Array(0)));
        const ok = await r.waitFor(() => (indexOf(r.peek(), HEAD) >= 0 ? true : null), timeoutMs);
        if (!ok) throw new Error('no circle reply');
        return 'file list received';
      } finally {
        r.dispose();
        sock.close();
      }
    },
    async sseries() {
      // No handshake exists; an accepted connection on 50200 is the signal.
      const sock = await transport.connect(hostOf('sseries'), ports.sseries, timeoutMs);
      sock.close();
      return 'port 50200 open (make sure "third-party control" is enabled)';
    },
  };

  const results = await Promise.all(
    ORDER.map((f) =>
      probes[f]().then(
        (detail) => ({ family: f, host: hostOf(f), detail }),
        () => null,
      ),
    ),
  );
  return results.find((r) => r !== null) ?? null;
}

export function createDriver(transport: TcpTransport, family: FamilyId, host: string, ports: Partial<Ports> = {}): FanDriver {
  const p = { ...DEFAULT_PORTS, ...ports };
  switch (family) {
    case 'sseries':
      return new SSeriesDriver(transport, host, { port: p.sseries });
    case 'f1http':
      return new F1HttpDriver(transport, host, { port: p.f1http });
    case 'legacy':
      return new LegacyDriver(transport, host, { controlPort: p.legacyControl, uploadPort: p.legacyUpload });
    case 'circle':
      return new CircleDriver(transport, host, { port: p.circle });
  }
}
