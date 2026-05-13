import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHostStore } from "../../../services/hosts/hostStore.js";
import type { Host } from "../../../services/hosts/types.js";

const sampleHost = (id: string): Host => ({
  id,
  label: id.toUpperCase(),
  hostname: "192.168.1.50",
  createdAt: "2026-05-13T10:00:00Z",
  services: [],
});

describe("hostStore", () => {
  let dir: string;
  let path: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "hoststore-"));
    path = join(dir, "hosts.json");
  });

  it("starts empty when file missing", () => {
    const s = createHostStore(path);
    expect(s.list()).toEqual([]);
    expect(s.getVersion()).toBe(1);
  });

  it("upsert inserts a new host", () => {
    const s = createHostStore(path);
    s.upsert(sampleHost("h1"));
    expect(s.list()).toHaveLength(1);
    expect(s.get("h1")?.id).toBe("h1");
  });

  it("upsert replaces an existing host", () => {
    const s = createHostStore(path);
    s.upsert(sampleHost("h1"));
    s.upsert({ ...sampleHost("h1"), label: "renamed" });
    expect(s.list()).toHaveLength(1);
    expect(s.get("h1")?.label).toBe("renamed");
  });

  it("delete removes a host", () => {
    const s = createHostStore(path);
    s.upsert(sampleHost("h1"));
    s.upsert(sampleHost("h2"));
    s.delete("h1");
    expect(s.list().map((h) => h.id)).toEqual(["h2"]);
  });

  it("persists across instances", () => {
    const s1 = createHostStore(path);
    s1.upsert(sampleHost("h1"));
    const s2 = createHostStore(path);
    expect(s2.get("h1")?.id).toBe("h1");
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));
});
