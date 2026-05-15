/**
 * sshExec spawns ssh with the alias resolved from the video-gen binding.
 *
 * Stubs Bun.spawn with bun:test's mock helper; the runtime is installed via
 * `_setCapabilitiesRuntimeForTesting`. Verifies the host argument lands at
 * index 4 of the argv (after the two `-o ...` pairs).
 */
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  spyOn,
} from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventEmitter } from "node:events";

import { sshExec } from "../../../services/ltx/ssh.js";
import {
  _setCapabilitiesRuntimeForTesting,
  type CapabilitiesRuntime,
} from "../../../bootstrap/initCapabilities.js";
import { createHostStore } from "../../../services/hosts/hostStore.js";
import { createBindingHistory } from "../../../services/hosts/bindingHistory.js";
import { createBindingStore } from "../../../services/hosts/bindingStore.js";
import { createResolver } from "../../../services/capabilities/resolver.js";
import { createBreaker } from "../../../services/capabilities/breaker.js";

let dir: string;
let spawnSpy: ReturnType<typeof spyOn>;

function installRuntime(opts: { hostname: string; sshAlias?: string }): void {
  const hosts = createHostStore(join(dir, "hosts.json"));
  const history = createBindingHistory(join(dir, "history.json"));
  const bindings = createBindingStore({
    bindingsPath: join(dir, "bindings.json"),
    history,
  });
  hosts.upsert({
    id: "melmbox",
    label: "melmbox",
    hostname: opts.hostname,
    sshAlias: opts.sshAlias,
    createdAt: "1",
    services: [],
  });
  bindings.set("video-gen", { hostId: "melmbox", providerId: "comfyui" });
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

function fakeSpawnReturn(): unknown {
  return {
    stdout: new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("ok\n"));
        controller.close();
      },
    }),
    stderr: new ReadableStream<Uint8Array>({
      start(controller) {
        controller.close();
      },
    }),
    exited: Promise.resolve(0),
  };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ltx-ssh-"));
  spawnSpy = spyOn(Bun, "spawn").mockImplementation(
    () => fakeSpawnReturn() as ReturnType<typeof Bun.spawn>,
  );
});

afterEach(() => {
  spawnSpy.mockRestore();
  _setCapabilitiesRuntimeForTesting(null);
  rmSync(dir, { recursive: true, force: true });
});

describe("sshExec", () => {
  it("spawns ssh with the host.sshAlias when set", async () => {
    installRuntime({ hostname: "192.168.30.50", sshAlias: "melmbox" });
    const res = await sshExec("uptime");
    expect(res.exitCode).toBe(0);
    const argv = spawnSpy.mock.calls[0]?.[0] as string[];
    expect(argv[0]).toBe("ssh");
    // argv: [ssh, -o, ConnectTimeout=10, -o, BatchMode=yes, <target>, <cmd>]
    expect(argv[5]).toBe("melmbox");
    expect(argv[6]).toBe("uptime");
  });

  it("falls back to host.hostname when sshAlias is undefined", async () => {
    installRuntime({ hostname: "192.168.30.50" });
    const res = await sshExec("uptime");
    expect(res.exitCode).toBe(0);
    const argv = spawnSpy.mock.calls[0]?.[0] as string[];
    expect(argv[5]).toBe("192.168.30.50");
  });

  it("returns exit-1 without spawning when video-gen is unbound", async () => {
    _setCapabilitiesRuntimeForTesting(null);
    const res = await sshExec("uptime");
    expect(res.exitCode).toBe(1);
    expect(res.stderr).toContain("video-gen");
    expect(spawnSpy).not.toHaveBeenCalled();
  });
});
