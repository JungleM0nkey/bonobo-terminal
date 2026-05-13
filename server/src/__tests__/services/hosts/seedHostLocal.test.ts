import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHostStore } from "../../../services/hosts/hostStore.js";
import { seedHostLocal } from "../../../services/hosts/seedHostLocal.js";

describe("seedHostLocal", () => {
  let dir: string;
  let path: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "seed-"));
    path = join(dir, "hosts.json");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("creates host_local on first call", () => {
    const store = createHostStore(path);
    seedHostLocal(store, () => "2026-05-13T10:00:00Z");
    const h = store.get("host_local");
    expect(h?.hostname).toBe("127.0.0.1");
    expect(h?.label).toBe("Localhost");
    expect(h?.services).toEqual([]);
  });

  it("is idempotent — running twice produces one entry", () => {
    const store = createHostStore(path);
    seedHostLocal(store, () => "2026-05-13T10:00:00Z");
    seedHostLocal(store, () => "2026-05-13T11:00:00Z");
    expect(store.list().filter((h) => h.id === "host_local")).toHaveLength(1);
  });

  it("does not overwrite an existing host_local", () => {
    const store = createHostStore(path);
    seedHostLocal(store, () => "2026-05-13T10:00:00Z");
    store.upsert({
      id: "host_local",
      label: "edited",
      hostname: "127.0.0.1",
      createdAt: "2026-05-13T10:00:00Z",
      services: [{ providerId: "ollama", port: 11434, enabled: true, auth: null }],
    });
    seedHostLocal(store, () => "2026-05-13T11:00:00Z");
    const h = store.get("host_local");
    expect(h?.label).toBe("edited");
    expect(h?.services).toHaveLength(1);
  });
});
