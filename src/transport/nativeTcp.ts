// Real sockets on iOS / Android via react-native-tcp-socket.
// interface: 'wifi' makes Android use the fan's Wi-Fi even though it has no
// internet (otherwise Android may send the traffic over mobile data).
// Needs a development build (not Expo Go): `npx expo run:android` or EAS.

import { Platform } from 'react-native';
import type { TcpSocket, TcpTransport } from '../protocols/transport';

export function nativeTransportAvailable(): boolean {
  if (Platform.OS === 'web') return false;
  try {
    return !!require('react-native-tcp-socket').default?.createConnection;
  } catch {
    return false;
  }
}

export const nativeTransport: TcpTransport = {
  connect(host, port, timeoutMs) {
    const Tcp = require('react-native-tcp-socket').default;
    return new Promise<TcpSocket>((resolve, reject) => {
      let settled = false;
      const s = Tcp.createConnection(
        { host, port, connectTimeout: timeoutMs, ...(Platform.OS === 'android' ? { interface: 'wifi' } : {}) },
        () => {
          settled = true;
          s.setNoDelay(true);
          resolve({
            write: (b: Uint8Array) =>
              new Promise<void>((res, rej) => {
                s.write(b, undefined, (e?: Error) => (e ? rej(e) : res()));
              }),
            onData: (cb: (b: Uint8Array) => void) => {
              const h = (d: any) =>
                cb(typeof d === 'string' ? Uint8Array.from(d, (c) => c.charCodeAt(0) & 0xff) : new Uint8Array(d));
              s.on('data', h);
              return () => s.off?.('data', h);
            },
            onClose: (cb: (e?: Error) => void) => {
              const h = () => cb();
              s.on('close', h);
              return () => s.off?.('close', h);
            },
            close: () => s.destroy(),
          });
        },
      );
      s.on('error', (e: Error) => {
        if (!settled) {
          settled = true;
          reject(e);
        }
      });
      setTimeout(() => {
        if (!settled) {
          settled = true;
          s.destroy();
          reject(new Error(`Could not reach ${host}:${port}`));
        }
      }, timeoutMs + 500);
    });
  },
};
