import type { HostStore } from "./hostStore.js";

export const HOST_LOCAL_ID = "host_local";

export function seedHostLocal(store: HostStore, now: () => string = () => new Date().toISOString()): void {
  if (store.get(HOST_LOCAL_ID)) return;
  store.upsert({
    id: HOST_LOCAL_ID,
    label: "Localhost",
    hostname: "127.0.0.1",
    createdAt: now(),
    services: [],
  });
}
