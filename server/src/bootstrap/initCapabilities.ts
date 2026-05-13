import { join } from "node:path";
import { createLogger } from "../utils/logger.js";
import {
  assertCapabilityCoverage,
  createBreaker,
  createResolver,
  type Resolver,
} from "../services/capabilities/index.js";
import {
  createHostStore, createBindingStore, createBindingHistory,
  seedHostLocal,
} from "../services/hosts/index.js";
import { _resetProvidersForTesting } from "../services/providers/registry.js";

type Log = ReturnType<typeof createLogger>;

const DEFAULT_DATA_DIR = new URL("../../data", import.meta.url).pathname;

interface CapabilitiesRuntime {
  resolver: Resolver;
}

let runtime: CapabilitiesRuntime | null = null;

export function getCapabilitiesRuntime(): CapabilitiesRuntime {
  if (!runtime) throw new Error("Capabilities runtime not initialized; set CAPABILITIES_BOOT_GATE=1");
  return runtime;
}

/** Phase-A boot init. No-op unless CAPABILITIES_BOOT_GATE=1. */
export async function initCapabilities(log: Log): Promise<void> {
  if (process.env.CAPABILITIES_BOOT_GATE !== "1") {
    log.debug("Capabilities subsystem skipped (CAPABILITIES_BOOT_GATE != 1)");
    return;
  }

  const dataDir = process.env.CAPABILITIES_DATA_DIR ?? DEFAULT_DATA_DIR;
  const hostsPath = join(dataDir, "hosts.json");
  const bindingsPath = join(dataDir, "capability-bindings.json");
  const historyPath = join(dataDir, "binding-history.json");

  // Side-effect import — registers built-in providers. Skip gate is for tests.
  if (process.env.CAPABILITIES_SKIP_PROVIDERS !== "1") {
    await import("../services/providers/index.js");
  }

  assertCapabilityCoverage();

  const hosts = createHostStore(hostsPath);
  const history = createBindingHistory(historyPath);
  const bindings = createBindingStore({ bindingsPath, history });

  seedHostLocal(hosts);

  const breaker = createBreaker();
  const resolver = createResolver({ hosts, bindings, breaker });

  runtime = { resolver };
  log.info(`Capabilities subsystem initialized (hosts=${hosts.list().length}, bindings=${Object.keys(bindings.getAll()).length})`);
}

/** Test-only. Resets the singleton and the provider registry. */
export function _resetCapabilitiesForTesting(): void {
  runtime = null;
  _resetProvidersForTesting();
}
