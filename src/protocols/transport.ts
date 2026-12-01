// Every fan family is reached through plain TCP sockets (even the HTTP family:
// see http.ts). Platforms plug in their own TcpTransport:
//   - phone: react-native-tcp-socket (src/transport/nativeTcp.ts)
//   - tests / mock tools: Node "net" (tools/nodeTransport.ts)
//   - web demo: in-memory simulator (src/sim/memoryTransport.ts)

import { concat, indexOf, sleep } from './bytes';

export interface TcpSocket {
  write(data: Uint8Array): Promise<void>;
  /** Subscribe to incoming bytes; returns an unsubscribe function. */
  onData(cb: (chunk: Uint8Array) => void): () => void;
  onClose(cb: (err?: Error) => void): () => void;
  close(): void;
}

export interface TcpTransport {
  connect(host: string, port: number, timeoutMs: number): Promise<TcpSocket>;
}

/**
 * Collects everything a socket receives so drivers can "wait for a frame"
 * without juggling callbacks. Bytes stay in the buffer until consumed.
 */
export class ByteReader {
  private buf: Uint8Array = new Uint8Array(0);
  private waiters: Array<() => void> = [];
  private closed = false;
  private offData: () => void;
  private offClose: () => void;

  constructor(private sock: TcpSocket) {
    this.offData = sock.onData((c) => {
      this.buf = concat(this.buf, c);
      this.wake();
    });
    this.offClose = sock.onClose(() => {
      this.closed = true;
      this.wake();
    });
  }

  private wake() {
    const w = this.waiters;
    this.waiters = [];
    w.forEach((f) => f());
  }

  get isClosed() {
    return this.closed;
  }

  get size() {
    return this.buf.length;
  }

  /** Take every buffered byte. */
  takeAll(): Uint8Array {
    const b = this.buf;
    this.buf = new Uint8Array(0);
    return b;
  }

  peek(): Uint8Array {
    return this.buf;
  }

  /** Drop the first n bytes. */
  consume(n: number) {
    this.buf = this.buf.slice(n);
  }

  private waitForChange(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const t = setTimeout(() => {
        this.waiters = this.waiters.filter((f) => f !== done);
        resolve();
      }, ms);
      const done = () => {
        clearTimeout(t);
        resolve();
      };
      this.waiters.push(done);
    });
  }

  /**
   * Wait until `match(buffer)` returns a value, or time out (returns null).
   * `match` may consume from the buffer itself.
   */
  async waitFor<T>(match: () => T | null, timeoutMs: number): Promise<T | null> {
    const end = Date.now() + timeoutMs;
    for (;;) {
      const v = match();
      if (v !== null) return v;
      const left = end - Date.now();
      if (left <= 0 || this.closed) return null;
      await this.waitForChange(left);
    }
  }

  /** Wait for a frame that ends with `tail`; returns and consumes it. */
  async readUntil(tail: Uint8Array, timeoutMs: number): Promise<Uint8Array | null> {
    return this.waitFor(() => {
      const i = indexOf(this.buf, tail);
      if (i < 0) return null;
      const frame = this.buf.slice(0, i + tail.length);
      this.consume(i + tail.length);
      return frame;
    }, timeoutMs);
  }

  /** Collect whatever arrives during `ms` milliseconds. */
  async collectFor(ms: number): Promise<Uint8Array> {
    await sleep(ms);
    return this.takeAll();
  }

  /** Wait until the peer closes the socket (or timeout); returns all bytes. */
  async readToClose(timeoutMs: number): Promise<Uint8Array> {
    await this.waitFor(() => (this.closed ? true : null), timeoutMs);
    return this.takeAll();
  }

  dispose() {
    this.offData();
    this.offClose();
  }
}

export async function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      p,
      new Promise<T>((_, rej) => {
        t = setTimeout(() => rej(new Error(`${what} timed out after ${ms} ms`)), ms);
      }),
    ]);
  } finally {
    if (t) clearTimeout(t);
  }
}
