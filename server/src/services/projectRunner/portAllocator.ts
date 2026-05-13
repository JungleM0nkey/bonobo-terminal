// server/src/services/projectRunner/portAllocator.ts
export interface PortAllocatorOpts {
  start: number;     // inclusive
  end: number;       // inclusive
}

export interface PortAllocator {
  allocate: (preferred?: number) => number | null;
  release: (port: number) => void;
  isReserved: (port: number) => boolean;
}

export function createPortAllocator({ start, end }: PortAllocatorOpts): PortAllocator {
  const reserved = new Set<number>();
  return {
    allocate(preferred) {
      if (preferred !== undefined && preferred >= start && preferred <= end && !reserved.has(preferred)) {
        reserved.add(preferred);
        return preferred;
      }
      for (let p = start; p <= end; p++) {
        if (!reserved.has(p)) { reserved.add(p); return p; }
      }
      return null;
    },
    release(port) { reserved.delete(port); },
    isReserved(port) { return reserved.has(port); },
  };
}
