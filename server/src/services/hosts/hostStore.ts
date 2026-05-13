import { loadJson, saveJson } from "../../utils/jsonFileStore.js";
import type { Host, HostsFile } from "./types.js";

const CURRENT_VERSION = 1;

export interface HostStore {
  list(): Host[];
  get(id: string): Host | undefined;
  upsert(host: Host): void;
  delete(id: string): void;
  getVersion(): number;
}

export function createHostStore(filePath: string): HostStore {
  let cache: HostsFile = loadJson<HostsFile>(filePath, {
    $schema: "./schemas/hosts.schema.json",
    version: CURRENT_VERSION,
    hosts: [],
  });
  if (cache.version !== CURRENT_VERSION) {
    cache = { ...cache, version: CURRENT_VERSION };
    saveJson(filePath, cache);
  }

  function persist(): void {
    saveJson(filePath, cache);
  }

  return {
    list: () => [...cache.hosts],
    get: (id) => cache.hosts.find((h) => h.id === id),
    upsert: (host) => {
      const idx = cache.hosts.findIndex((h) => h.id === host.id);
      if (idx >= 0) cache.hosts[idx] = host;
      else cache.hosts.push(host);
      persist();
    },
    delete: (id) => {
      cache.hosts = cache.hosts.filter((h) => h.id !== id);
      persist();
    },
    getVersion: () => cache.version,
  };
}
