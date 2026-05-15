/**
 * collectAllMetrics iterates the host store and surfaces a stable id per
 * entry.
 *
 * The SSH manager is fully mocked via mock.module — connect() always succeeds
 * with a fake conn id by default; individual cases override runCommand to
 * simulate connection failures.
 */
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  mock,
} from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventEmitter } from "node:events";

const runCommandImpl = { fn: async (_id: string, _cmd: string): Promise<{ stdout: string; stderr: string; exitCode: number }> => ({ stdout: "", stderr: "", exitCode: 0 }) };
const connectImpl = { fn: async (_cfg: unknown): Promise<string> => "conn-fake" };

mock.module("../../../services/ssh/sshManager.js", () => ({
  sshManager: {
    connect: (cfg: unknown) => connectImpl.fn(cfg),
    runCommand: (id: string, cmd: string) => runCommandImpl.fn(id, cmd),
    disconnect: async (_id: string) => {},
    listConnections: () => [],
  },
}));

import {
  collectAllMetrics,
  destroyHostSshConns,
} from "../../../services/metrics/resourceCollector.js";
import {
  _setCapabilitiesRuntimeForTesting,
  type CapabilitiesRuntime,
} from "../../../bootstrap/initCapabilities.js";
import { createHostStore } from "../../../services/hosts/hostStore.js";
import { createBindingHistory } from "../../../services/hosts/bindingHistory.js";
import { createBindingStore } from "../../../services/hosts/bindingStore.js";
import { createResolver } from "../../../services/capabilities/resolver.js";
import { createBreaker } from "../../../services/capabilities/breaker.js";
import { HOST_LOCAL_ID } from "../../../services/hosts/seedHostLocal.js";

let dir: string;

function buildRuntime(): void {
  const hosts = createHostStore(join(dir, "hosts.json"));
  const history = createBindingHistory(join(dir, "history.json"));
  const bindings = createBindingStore({
    bindingsPath: join(dir, "bindings.json"),
    history,
  });
  hosts.upsert({
    id: HOST_LOCAL_ID,
    label: "local",
    hostname: "localhost",
    createdAt: "1",
    services: [],
  });
  hosts.upsert({
    id: "melmbox",
    label: "melmbox",
    hostname: "192.168.30.50",
    sshAlias: "melmbox",
    createdAt: "1",
    services: [],
  });
  const breaker = createBreaker({ now: () => 0 });
  const resolver = createResolver({ hosts, bindings, breaker });
  const runtime: CapabilitiesRuntime = {
    resolver,
    hosts,
    bindings,
    hostHealthEmitter: new EventEmitter(),
    circuitStateEmitter: new EventEmitter(),
    monitor: null,
  };
  _setCapabilitiesRuntimeForTesting(runtime);
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "rc-"));
  // Reset to a stub that returns empty data — keeps the local collector path
  // from doing anything fragile in CI (it still runs Bun.spawn, but the
  // remote side under test goes through runCommandImpl).
  runCommandImpl.fn = async () => ({ stdout: "", stderr: "", exitCode: 0 });
  connectImpl.fn = async () => "conn-fake";
});

afterEach(() => {
  destroyHostSshConns();
  _setCapabilitiesRuntimeForTesting(null);
  rmSync(dir, { recursive: true, force: true });
});

describe("collectAllMetrics", () => {
  it("emits an entry per registered host with the stable host id", async () => {
    buildRuntime();
    const payload = await collectAllMetrics();

    expect(payload.hosts.length).toBe(2);
    const ids = payload.hosts.map((h) => h.id);
    expect(ids).toContain(HOST_LOCAL_ID);
    expect(ids).toContain("melmbox");

    const melmbox = payload.hosts.find((h) => h.id === "melmbox");
    expect(melmbox?.label).toBe("melmbox");
    expect(melmbox?.hostname).toBe("192.168.30.50");
  });

  it("surfaces an ssh-connect failure as an error entry without throwing", async () => {
    buildRuntime();
    connectImpl.fn = async () => {
      throw new Error("ECONNREFUSED");
    };

    const payload = await collectAllMetrics();
    const melmbox = payload.hosts.find((h) => h.id === "melmbox");
    expect(melmbox).toBeDefined();
    expect(melmbox?.error).toContain("ssh connect failed");
    expect(melmbox?.cpu).toBeUndefined();
  });

  it("falls back to local-only when the capabilities runtime is dormant", async () => {
    _setCapabilitiesRuntimeForTesting(null);
    const payload = await collectAllMetrics();
    expect(payload.hosts.length).toBe(1);
    expect(payload.hosts[0].id).toBe(HOST_LOCAL_ID);
  });
});
