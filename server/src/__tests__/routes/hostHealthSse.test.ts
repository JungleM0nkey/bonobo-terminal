/**
 * SSE host-health + circuit-state route tests (Phase D PD-5).
 *
 * Builds an in-memory capabilities runtime with two fresh EventEmitters,
 * installs it via `_setCapabilitiesRuntimeForTesting`, mounts
 * `hostHealthSseRoutes` on a fresh Hono app, then reads the streaming
 * response body via `getReader()`. Emitting on the runtime emitter pushes
 * frames into the response stream — we assert the SSE wire format
 * (`event:` + `data:` lines) on those frames.
 *
 * Bun + Hono note: `app.request()` returns a `Response` whose `body` is a
 * `ReadableStream<Uint8Array>`. We read one chunk at a time with a small
 * per-read timeout so the test fails fast if no frame arrives.
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventEmitter } from "node:events";
import { Hono } from "hono";

import { hostHealthSseRoutes } from "../../routes/system/hostHealthSse.js";
import {
  _setCapabilitiesRuntimeForTesting,
  type CapabilitiesRuntime,
} from "../../bootstrap/initCapabilities.js";
import { createResolver } from "../../services/capabilities/resolver.js";
import { createBreaker } from "../../services/capabilities/breaker.js";
import { createHostStore } from "../../services/hosts/hostStore.js";
import { createBindingHistory } from "../../services/hosts/bindingHistory.js";
import { createBindingStore } from "../../services/hosts/bindingStore.js";

let tmpDir: string;
let app: Hono;
let runtime: CapabilitiesRuntime;
let hostHealthEmitter: EventEmitter;
let circuitStateEmitter: EventEmitter;

function buildRuntime(): CapabilitiesRuntime {
  const hostsPath = join(tmpDir, "hosts.json");
  const bindingsPath = join(tmpDir, "bindings.json");
  const historyPath = join(tmpDir, "history.json");
  const hosts = createHostStore(hostsPath);
  hosts.upsert({
    id: "h1",
    label: "fixture",
    hostname: "localhost",
    createdAt: "1",
    services: [{ providerId: "ollama", port: 11434, enabled: true, auth: null }],
  });
  const bindings = createBindingStore({
    bindingsPath,
    history: createBindingHistory(historyPath),
  });
  const breaker = createBreaker({ now: () => 0 });
  const resolver = createResolver({ hosts, bindings, breaker });
  hostHealthEmitter = new EventEmitter();
  circuitStateEmitter = new EventEmitter();
  return {
    resolver, hosts, bindings,
    hostHealthEmitter, circuitStateEmitter,
    monitor: null,
  };
}

/** Read one chunk from the SSE stream, with a hard timeout. */
async function readChunk(
  // Bun typings: ReadableStream<any>.getReader() returns the wider `any`
  // form. Accept it as such for test ergonomics.
  reader: { read(): Promise<{ value?: Uint8Array; done?: boolean }> },
  timeoutMs = 2000,
): Promise<string> {
  const timeoutSentinel = { value: undefined };
  const result = await Promise.race([
    reader.read(),
    Bun.sleep(timeoutMs).then(() => timeoutSentinel),
  ]);
  const value = (result as { value?: Uint8Array }).value;
  return new TextDecoder().decode(value ?? new Uint8Array());
}

/** Wait until `predicate(text)` is true across accumulated reads, or fail. */
async function readUntil(
  // Bun typings: ReadableStream<any>.getReader() returns the wider `any`
  // form. Accept it as such for test ergonomics.
  reader: { read(): Promise<{ value?: Uint8Array; done?: boolean }> },
  predicate: (acc: string) => boolean,
  budgetMs = 3000,
): Promise<string> {
  const start = Date.now();
  let acc = "";
  while (Date.now() - start < budgetMs) {
    const chunk = await readChunk(reader, 500);
    acc += chunk;
    if (predicate(acc)) return acc;
  }
  return acc;
}

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), "sse-caps-"));
  app = new Hono();
  app.route("/api", hostHealthSseRoutes);
  runtime = buildRuntime();
  _setCapabilitiesRuntimeForTesting(runtime);
});

afterEach(() => {
  _setCapabilitiesRuntimeForTesting(null);
  rmSync(tmpDir, { recursive: true, force: true });
});

describe("GET /api/system/host-health (SSE)", () => {
  it("returns 503 when the capabilities subsystem is not initialized", async () => {
    _setCapabilitiesRuntimeForTesting(null);
    const res = await app.request("/api/system/host-health");
    expect(res.status).toBe(503);
  });

  it("sets text/event-stream content type", async () => {
    const res = await app.request("/api/system/host-health");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    await res.body!.cancel();
  });

  it("emits an initial snapshot frame containing the host list", async () => {
    const res = await app.request("/api/system/host-health");
    const reader = res.body!.getReader();
    const text = await readUntil(reader, (acc) => acc.includes("event: snapshot"));
    expect(text).toContain("event: snapshot");
    expect(text).toContain('"hostname":"localhost"');
    await reader.cancel();
  });

  it("forwards host-health transitions emitted on the runtime emitter", async () => {
    const res = await app.request("/api/system/host-health");
    const reader = res.body!.getReader();
    // Drain the snapshot first
    await readUntil(reader, (acc) => acc.includes("event: snapshot"));
    // Emit a transition
    hostHealthEmitter.emit("transition", { hostId: "h1", providerId: "ollama", ok: false });
    const text = await readUntil(reader, (acc) => acc.includes("event: host-health"));
    expect(text).toContain("event: host-health");
    expect(text).toContain('"hostId":"h1"');
    expect(text).toContain('"providerId":"ollama"');
    expect(text).toContain('"ok":false');
    await reader.cancel();
  });
});

describe("GET /api/system/circuit-state (SSE)", () => {
  it("returns 503 when the capabilities subsystem is not initialized", async () => {
    _setCapabilitiesRuntimeForTesting(null);
    const res = await app.request("/api/system/circuit-state");
    expect(res.status).toBe(503);
  });

  it("sets text/event-stream content type and emits a ready frame", async () => {
    const res = await app.request("/api/system/circuit-state");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const reader = res.body!.getReader();
    const text = await readUntil(reader, (acc) => acc.includes("event: ready"));
    expect(text).toContain("event: ready");
    await reader.cancel();
  });

  it("forwards circuit-state transitions emitted on the runtime emitter", async () => {
    const res = await app.request("/api/system/circuit-state");
    const reader = res.body!.getReader();
    await readUntil(reader, (acc) => acc.includes("event: ready"));
    circuitStateEmitter.emit("transition", { hostId: "h1", providerId: "ollama", state: "open" });
    const text = await readUntil(reader, (acc) => acc.includes("event: circuit-state"));
    expect(text).toContain("event: circuit-state");
    expect(text).toContain('"hostId":"h1"');
    expect(text).toContain('"state":"open"');
    await reader.cancel();
  });
});
