/// <reference types="node" />
// TcpTransport for Node (tests and command-line tools).
import net from 'node:net';
import { TcpSocket, TcpTransport } from '../src/protocols/transport';
import { FanSimulator } from '../src/sim/simulator';

export const nodeTransport: TcpTransport = {
  connect(host, port, timeoutMs) {
    return new Promise<TcpSocket>((resolve, reject) => {
      const s = net.createConnection({ host, port });
      s.setNoDelay(true);
      const t = setTimeout(() => {
        s.destroy();
        reject(new Error(`connect ${host}:${port} timed out`));
      }, timeoutMs);
      s.once('error', (e) => {
        clearTimeout(t);
        reject(e);
      });
      s.once('connect', () => {
        clearTimeout(t);
        s.removeAllListeners('error');
        s.on('error', () => {});
        resolve({
          write: (b) => new Promise<void>((res, rej) => s.write(b, (e) => (e ? rej(e) : res()))),
          onData: (cb) => {
            const h = (d: Buffer) => cb(new Uint8Array(d));
            s.on('data', h);
            return () => s.off('data', h);
          },
          onClose: (cb) => {
            const h = () => cb();
            s.on('close', h);
            return () => s.off('close', h);
          },
          close: () => s.destroy(),
        });
      });
    });
  },
};

/** Serve a FanSimulator on real TCP ports. Returns a stop() function. */
export async function serveSimulator(sim: FanSimulator, host = '0.0.0.0'): Promise<() => Promise<void>> {
  const servers: net.Server[] = [];
  for (const port of sim.listenPorts()) {
    const server = net.createServer((sock) => {
      sock.setNoDelay(true);
      sock.on('error', () => {});
      const conn = sim.accept(port, {
        send: (b) => sock.write(b),
        end: () => sock.end(),
      });
      if (!conn) return sock.destroy();
      sock.on('data', (d: Buffer) => conn.onData(new Uint8Array(d)));
      sock.on('close', () => conn.onClose?.());
    });
    await new Promise<void>((res, rej) => {
      server.once('error', rej);
      server.listen(port, host, () => res());
    });
    servers.push(server);
  }
  return () => Promise.all(servers.map((s) => new Promise<void>((r) => s.close(() => r())))).then(() => {});
}
