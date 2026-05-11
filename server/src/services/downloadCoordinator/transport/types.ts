/**
 * Shared transport contracts.
 *
 * `transport/easydl.ts` implements the callback-driven lifecycle defined
 * here so the coordinator can drive it through a stable seam. The types
 * live here (not inside the transport) so additional transports could be
 * added later without circular imports.
 */

export interface TransportProgress {
  downloaded: number;
  total: number;
  speed: number;
  /** 0-100 with 2 decimals. */
  percent: number;
}

export interface TransportCallbacks {
  onMetadata: (meta: { totalBytes: number; savedFilePath: string }) => void;
  onProgress: (p: TransportProgress) => void;
  onComplete: () => void;
  onError: (err: Error) => void;
  onSizeLimitExceeded: (sizeBytes: number, limitBytes: number) => void;
}

export interface TransportHandle {
  /** Cancel and tear down. Idempotent. */
  cancel(): void;
  /** Optional pause hook. Transports that don't support pausing may omit. */
  pause?(): void;
  /** Optional resume hook. Transports that don't support resuming may omit. */
  resume?(): void;
}
