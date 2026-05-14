import { loadJson, saveJson } from "../../utils/jsonFileStore.js";
import type { BindingRecord, CapabilityId } from "../capabilities/types.js";
import type { BindingsFile } from "./types.js";
import type { BindingHistory } from "./bindingHistory.js";

const CURRENT_VERSION = 1;

export interface BindingStore {
  getAll(): Partial<Record<CapabilityId, BindingRecord>>;
  get(capability: CapabilityId): BindingRecord | undefined;
  set(capability: CapabilityId, binding: BindingRecord): void;
  delete(capability: CapabilityId): void;
}

export interface BindingStoreOptions {
  bindingsPath: string;
  history: BindingHistory;
  /** Returns an ISO timestamp string. Injectable for tests. */
  now?: () => string;
}

export function createBindingStore(opts: BindingStoreOptions): BindingStore {
  const now = opts.now ?? (() => new Date().toISOString());
  const cache: BindingsFile = loadJson<BindingsFile>(opts.bindingsPath, {
    $schema: "./schemas/capability-bindings.schema.json",
    version: CURRENT_VERSION,
    bindings: {},
  });

  function persist(): void {
    saveJson(opts.bindingsPath, cache);
  }

  return {
    getAll: () => ({ ...cache.bindings }),
    get: (cap) => cache.bindings[cap],
    set: (cap, binding) => {
      const previous = cache.bindings[cap] ?? null;
      cache.bindings[cap] = binding;
      persist();
      opts.history.append({ at: now(), capability: cap, from: previous, to: binding });
    },
    delete: (cap) => {
      const previous = cache.bindings[cap] ?? null;
      if (previous === null) return;
      delete cache.bindings[cap];
      persist();
      opts.history.append({ at: now(), capability: cap, from: previous, to: null });
    },
  };
}
