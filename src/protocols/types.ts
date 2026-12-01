// The common shape every fan family driver implements, so the UI never
// needs to know which wire protocol is underneath.

export type FamilyId = 'sseries' | 'f1http' | 'legacy' | 'circle';

export const FAMILY_LABELS: Record<FamilyId, string> = {
  sseries: 'S-series (official third-party control)',
  f1http: '5D HOLO F1 (HTTP)',
  legacy: 'Legacy TCP (5D HoLo / F-Mini)',
  circle: '3D Circle',
};

export interface FanFile {
  /** The index the fan itself uses for this file (not always 0-based). */
  index: number;
  name: string;
}

export interface FanStatus {
  /** null = this family cannot list files. */
  files: FanFile[] | null;
  playingIndex: number | null;
  playingName: string | null;
  isPlaying: boolean | null;
}

export interface Capabilities {
  listFiles: boolean;
  playFile: boolean;
  /** Play by number only (no file list available). */
  playByNumber: boolean;
  pause: boolean;
  resume: boolean;
  /** pause/resume are one toggle command on this family. */
  playPauseToggle: boolean;
  next: boolean;
  previous: boolean;
  loop: boolean;
  power: boolean;
  /** power is one toggle command on this family. */
  powerToggle: boolean;
  brightness: boolean;
  upload: boolean;
  delete: boolean;
}

export type UploadProgress = (sentBytes: number, totalBytes: number) => void;

export interface FanDriver {
  readonly family: FamilyId;
  readonly host: string;
  readonly caps: Capabilities;
  status(): Promise<FanStatus>;
  play(file: FanFile | number): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  next(): Promise<void>;
  previous(): Promise<void>;
  loop(mode: 'one' | 'all'): Promise<void>;
  power(on: boolean): Promise<void>;
  brightness(dir: 'up' | 'down'): Promise<void>;
  upload(name: string, data: Uint8Array, onProgress?: UploadProgress): Promise<void>;
  delete(file: FanFile): Promise<void>;
  close(): void;
}

export class UnsupportedError extends Error {
  constructor(family: FamilyId, op: string) {
    super(`${FAMILY_LABELS[family]} fans don't support "${op}"`);
    this.name = 'UnsupportedError';
  }
}

export class FanProtocolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FanProtocolError';
  }
}

export const NO_CAPS: Capabilities = {
  listFiles: false, playFile: false, playByNumber: false, pause: false, resume: false,
  playPauseToggle: false, next: false, previous: false, loop: false, power: false,
  powerToggle: false, brightness: false, upload: false, delete: false,
};
