import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBindingHistory } from "../../../services/hosts/bindingHistory.js";

describe("bindingHistory", () => {
  let dir: string;
  let path: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "bhist-"));
    path = join(dir, "binding-history.json");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("starts empty", () => {
    const h = createBindingHistory(path);
    expect(h.list()).toEqual([]);
  });

  it("appends events in chronological order", () => {
    const h = createBindingHistory(path);
    h.append({ at: "1", capability: "vision", from: null, to: { hostId: "h1", providerId: "ollama" } });
    h.append({ at: "2", capability: "vision", from: { hostId: "h1", providerId: "ollama" }, to: null });
    expect(h.list().map((e) => e.at)).toEqual(["1", "2"]);
  });

  it("caps at 50 events, evicting the oldest", () => {
    const h = createBindingHistory(path);
    for (let i = 0; i < 60; i++) {
      h.append({ at: String(i), capability: "vision", from: null, to: null });
    }
    const events = h.list();
    expect(events).toHaveLength(50);
    expect(events[0]!.at).toBe("10");
    expect(events[49]!.at).toBe("59");
  });

  it("persists across instances", () => {
    const h1 = createBindingHistory(path);
    h1.append({ at: "1", capability: "vision", from: null, to: null });
    const h2 = createBindingHistory(path);
    expect(h2.list()).toHaveLength(1);
  });
});
