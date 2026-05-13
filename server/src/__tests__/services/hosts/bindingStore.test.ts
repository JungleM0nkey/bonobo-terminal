import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBindingStore } from "../../../services/hosts/bindingStore.js";
import { createBindingHistory } from "../../../services/hosts/bindingHistory.js";

describe("bindingStore", () => {
  let dir: string;
  let bindingsPath: string;
  let historyPath: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "bstore-"));
    bindingsPath = join(dir, "capability-bindings.json");
    historyPath = join(dir, "binding-history.json");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("starts empty", () => {
    const s = createBindingStore({
      bindingsPath,
      history: createBindingHistory(historyPath),
      now: () => "2026-05-13T10:00:00Z",
    });
    expect(s.getAll()).toEqual({});
    expect(s.get("vision")).toBeUndefined();
  });

  it("set persists and writes a history event", () => {
    const history = createBindingHistory(historyPath);
    const s = createBindingStore({ bindingsPath, history, now: () => "1" });
    s.set("vision", { hostId: "h1", providerId: "ollama", model: "qwen-vl" });
    expect(s.get("vision")).toEqual({ hostId: "h1", providerId: "ollama", model: "qwen-vl" });
    const events = history.list();
    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({
      at: "1",
      capability: "vision",
      from: null,
      to: { hostId: "h1", providerId: "ollama", model: "qwen-vl" },
    });
  });

  it("set replacing a binding records the old value in history", () => {
    const history = createBindingHistory(historyPath);
    const s = createBindingStore({ bindingsPath, history, now: () => "1" });
    s.set("vision", { hostId: "h1", providerId: "ollama" });
    s.set("vision", { hostId: "h2", providerId: "ollama" });
    const events = history.list();
    expect(events[1]!.from).toEqual({ hostId: "h1", providerId: "ollama" });
    expect(events[1]!.to).toEqual({ hostId: "h2", providerId: "ollama" });
  });

  it("delete clears the binding and records to: null", () => {
    const history = createBindingHistory(historyPath);
    const s = createBindingStore({ bindingsPath, history, now: () => "1" });
    s.set("vision", { hostId: "h1", providerId: "ollama" });
    s.delete("vision");
    expect(s.get("vision")).toBeUndefined();
    const events = history.list();
    expect(events[1]!.to).toBeNull();
  });

  it("persists across instances", () => {
    const h1 = createBindingHistory(historyPath);
    const s1 = createBindingStore({ bindingsPath, history: h1, now: () => "1" });
    s1.set("vision", { hostId: "h1", providerId: "ollama" });
    const h2 = createBindingHistory(historyPath);
    const s2 = createBindingStore({ bindingsPath, history: h2, now: () => "1" });
    expect(s2.get("vision")).toEqual({ hostId: "h1", providerId: "ollama" });
  });
});
