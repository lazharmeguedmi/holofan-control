// In-memory TcpTransport wired straight into a FanSimulator.
// Powers the web demo (browsers can't open raw sockets) and fast tests.

import { TcpSocket, TcpTransport } from '../protocols/transport';
import { FanSimulator } from './simulator';

export class MemoryTransport implements TcpTransport {
  constructor(private sim: FanSimulator, private latencyMs = 5) {}

  async connect(_host: string, port: number): Promise<TcpSocket> {
    const dataCbs = new Set<(b: Uint8Array) => void>();
    const closeCbs = new Set<(e?: Error) => void>();
    let closed = false;
    const later = (fn: () => void) => setTimeout(fn, this.latencyMs);
    const shut = () => {
      if (closed) return;
      closed = true;
      later(() => closeCbs.forEach((c) => c()));
    };
    const conn = this.sim.accept(port, {
      send: (b) => later(() => !closed && dataCbs.forEach((c) => c(b.slice()))),
      end: () => later(shut),
    });
    if (!conn) throw new Error(`Connection refused (port ${port})`);
    return {
      write: async (b) => {
        if (closed) throw new Error('socket closed');
        const copy = b.slice();
        later(() => conn.onData(copy));
      },
      onData: (cb) => (dataCbs.add(cb), () => dataCbs.delete(cb)),
      onClose: (cb) => (closeCbs.add(cb), () => closeCbs.delete(cb)),
      close: () => {
        conn.onClose?.();
        shut();
      },
    };
  }
}
