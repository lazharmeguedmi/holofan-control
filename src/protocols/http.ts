// A deliberately tiny HTTP/1.1 client that runs over our TcpTransport.
//
// Why not fetch()? The fan's Wi-Fi has no internet. On Android, fetch() may
// then go out over mobile data instead and never reach 192.168.4.1, and
// browsers block http:// calls from https pages. A raw socket that we bind
// to Wi-Fi (see nativeTcp.ts) avoids both problems.

import { ascii, concat, indexOf, latin1 } from './bytes';
import { ByteReader, TcpTransport } from './transport';

export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  body: Uint8Array;
  text(): string;
  json<T = any>(): T;
}

export interface HttpRequest {
  method?: 'GET' | 'POST';
  path: string;
  headers?: Record<string, string>;
  body?: Uint8Array;
  timeoutMs?: number;
  /** Called while the request body is being written. */
  onBodyProgress?: (sent: number, total: number) => void;
}

const CRLF2 = ascii('\r\n\r\n');
const WRITE_CHUNK = 16 * 1024;

export async function httpRequest(
  transport: TcpTransport,
  host: string,
  port: number,
  req: HttpRequest,
): Promise<HttpResponse> {
  const timeout = req.timeoutMs ?? 5000;
  const sock = await transport.connect(host, port, timeout);
  const reader = new ByteReader(sock);
  try {
    const body = req.body ?? new Uint8Array(0);
    const headers: Record<string, string> = {
      Host: port === 80 ? host : `${host}:${port}`,
      Connection: 'close',
      Accept: '*/*',
      ...(req.body ? { 'Content-Length': String(body.length) } : {}),
      ...req.headers,
    };
    let head = `${req.method ?? 'GET'} ${req.path} HTTP/1.1\r\n`;
    for (const [k, v] of Object.entries(headers)) head += `${k}: ${v}\r\n`;
    await sock.write(ascii(head + '\r\n'));
    for (let o = 0; o < body.length; o += WRITE_CHUNK) {
      await sock.write(body.subarray(o, Math.min(body.length, o + WRITE_CHUNK)));
      req.onBodyProgress?.(Math.min(body.length, o + WRITE_CHUNK), body.length);
    }

    // Wait for the full header block.
    const headerEnd = await reader.waitFor(() => {
      const i = indexOf(reader.peek(), CRLF2);
      return i >= 0 ? i : null;
    }, timeout);
    if (headerEnd === null) throw new Error(`No HTTP reply from ${host}:${port}${req.path}`);
    const all = reader.peek();
    const lines = latin1(all, 0, headerEnd).split('\r\n');
    const m = /^HTTP\/1\.[01] (\d{3})/.exec(lines[0]);
    if (!m) throw new Error(`Bad HTTP status line: ${lines[0]}`);
    const hdrs: Record<string, string> = {};
    for (const l of lines.slice(1)) {
      const c = l.indexOf(':');
      if (c > 0) hdrs[l.slice(0, c).trim().toLowerCase()] = l.slice(c + 1).trim();
    }
    reader.consume(headerEnd + 4);

    let raw: Uint8Array;
    const len = hdrs['content-length'];
    if (len !== undefined) {
      const n = parseInt(len, 10);
      await reader.waitFor(() => (reader.size >= n ? true : null), timeout);
      raw = reader.takeAll().slice(0, n);
    } else {
      raw = await reader.readToClose(timeout);
      if (/chunked/i.test(hdrs['transfer-encoding'] ?? '')) raw = dechunk(raw);
    }
    const res: HttpResponse = {
      status: parseInt(m[1], 10),
      headers: hdrs,
      body: raw,
      text: () => latin1(raw),
      json: () => JSON.parse(latin1(raw)),
    };
    return res;
  } finally {
    reader.dispose();
    sock.close();
  }
}

function dechunk(b: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [];
  let o = 0;
  for (;;) {
    const e = indexOf(b, ascii('\r\n'), o);
    if (e < 0) break;
    const size = parseInt(latin1(b, o, e), 16);
    if (!size) break;
    parts.push(b.slice(e + 2, e + 2 + size));
    o = e + 2 + size + 2;
  }
  return concat(...parts);
}

/** Build a multipart/form-data body by hand (works the same on every platform). */
export function multipart(
  fields: Array<{ name: string; value: string } | { name: string; filename: string; data: Uint8Array; type: string }>,
): { body: Uint8Array; contentType: string } {
  const boundary = 'holo' + Math.random().toString(16).slice(2) + Date.now().toString(16);
  const parts: Uint8Array[] = [];
  for (const f of fields) {
    if ('value' in f) {
      parts.push(ascii(`--${boundary}\r\nContent-Disposition: form-data; name="${f.name}"\r\n\r\n${f.value}\r\n`));
    } else {
      parts.push(
        ascii(
          `--${boundary}\r\nContent-Disposition: form-data; name="${f.name}"; filename="${f.filename}"\r\n` +
            `Content-Type: ${f.type}\r\n\r\n`,
        ),
        f.data,
        ascii('\r\n'),
      );
    }
  }
  parts.push(ascii(`--${boundary}--\r\n`));
  return { body: concat(...parts), contentType: `multipart/form-data; boundary=${boundary}` };
}
