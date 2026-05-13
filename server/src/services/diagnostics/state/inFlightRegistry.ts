// Tracks currently-running tool/op calls keyed by callId. Powers the
// "tool running 12s" indicator on the chat layout — synchronous read access
// without waiting for the SQLite write to land.

export interface InFlightEntry {
  tool: string;
  startedAt: number;
  convId?: string;
}

export interface InFlightSnapshot extends InFlightEntry {
  callId: string;
  elapsedMs: number;
}

export interface InFlightRegistry {
  start(callId: string, entry: InFlightEntry): void;
  end(callId: string): void;
  list(): InFlightEntry[];
  snapshot(now: number): InFlightSnapshot[];
}

export function createInFlightRegistry(): InFlightRegistry {
  const map = new Map<string, InFlightEntry>();
  return {
    start(callId, entry) { map.set(callId, entry); },
    end(callId) { map.delete(callId); },
    list() { return Array.from(map.values()); },
    snapshot(now) {
      return Array.from(map.entries()).map(([callId, entry]) => ({
        callId, ...entry, elapsedMs: now - entry.startedAt,
      }));
    },
  };
}
