import { join } from "node:path";
import { EventEmitter } from "node:events";
import { createLogger } from "../utils/logger.js";
import {
  assertCapabilityCoverage,
  createBreaker,
  createResolver,
  type Resolver,
  type BreakerState,
} from "../services/capabilities/index.js";
import {
  createHostStore, createBindingStore, createBindingHistory,
  createHostHealthMonitor, seedHostLocal,
} from "../services/hosts/index.js";
import type {
  HostStore, BindingStore, HostHealthMonitor, HostHealthTransition,
} from "../services/hosts/index.js";
import { _resetProvidersForTesting } from "../services/providers/registry.js";
import { runEnvBootstrap } from "./envBootstrap.js";
import { migrateNetworkHosts } from "./migrateNetworkHosts.js";
import { setVisionResolver } from "../services/agents/visionAgent.js";
import { setResearchResolver } from "../services/agents/researchAgentService.js";
import { setSummarizerResolver } from "../services/summarizer/index.js";

type Log = ReturnType<typeof createLogger>;

const DEFAULT_DATA_DIR = new URL("../../data", import.meta.url).pathname;

const ENV_VARS_THAT_BOOTSTRAP = [
  "VISION_OLLAMA_URL",
  "RESEARCH_AGENT_URL", "RESEARCH_AGENT_MELMBOX_URL",
  "LOCAL_OLLAMA_URL", "SUMMARIZER_MODEL",
];

/** Payload pushed onto `circuitStateEmitter` on every breaker transition. */
export interface CircuitStateTransition {
  hostId: string;
  providerId: string;
  state: BreakerState;
}

export interface CapabilitiesRuntime {
  resolver: Resolver;
  hosts: HostStore;
  bindings: BindingStore;
  /** Emits "transition" events of shape `HostHealthTransition` whenever the
   *  background monitor observes a service flipping ok→fail or fail→ok. */
  hostHealthEmitter: EventEmitter;
  /** Emits "transition" events of shape `CircuitStateTransition` on every
   *  breaker state change (deduped — see breaker.ts). */
  circuitStateEmitter: EventEmitter;
  /** Background host health monitor. May be null when no hosts exist at boot. */
  monitor: HostHealthMonitor | null;
}

let runtime: CapabilitiesRuntime | null = null;

export function getCapabilitiesRuntime(): CapabilitiesRuntime {
  if (!runtime) throw new Error("Capabilities runtime not initialized");
  return runtime;
}

/** Decide whether the capabilities subsystem should run on this boot.
 *  Returns true if:
 *    - CAPABILITIES_BOOT_GATE=1 (explicit opt-in), OR
 *    - hosts.json already exists with non-empty content, OR
 *    - any ENV_VARS_THAT_BOOTSTRAP is set (env-bootstrap will populate hosts.json). */
function shouldEnable(hostsFileExistsNonEmpty: boolean): boolean {
  if (process.env.CAPABILITIES_BOOT_GATE === "1") return true;
  if (hostsFileExistsNonEmpty) return true;
  return ENV_VARS_THAT_BOOTSTRAP.some((k) => process.env[k]);
}

export async function initCapabilities(log: Log): Promise<void> {
  const dataDir = process.env.CAPABILITIES_DATA_DIR ?? DEFAULT_DATA_DIR;
  const hostsPath = join(dataDir, "hosts.json");
  const bindingsPath = join(dataDir, "capability-bindings.json");
  const historyPath = join(dataDir, "binding-history.json");

  // Load stores up-front so we can inspect whether hosts.json exists with content.
  const hosts = createHostStore(hostsPath);
  const hadHostsAtBoot = hosts.list().length > 0;

  if (!shouldEnable(hadHostsAtBoot)) {
    log.debug("Capabilities subsystem skipped (no gate, no hosts.json, no env vars)");
    return;
  }

  // Side-effect import — registers built-in providers. Skip gate is for tests.
  if (process.env.CAPABILITIES_SKIP_PROVIDERS !== "1") {
    await import("../services/providers/index.js");
  }

  assertCapabilityCoverage();

  const history = createBindingHistory(historyPath);
  const bindings = createBindingStore({ bindingsPath, history });

  // One-shot legacy migration: translate network-hosts.json → hosts.json
  // before env-bootstrap, so operators with a prior topology preserve it.
  const legacyNetworkHostsPath = join(dataDir, "network-hosts.json");
  migrateNetworkHosts(hosts, legacyNetworkHostsPath);

  // Env-var bootstrap: only fires when hosts.json was empty.
  runEnvBootstrap({ hosts, bindings });

  seedHostLocal(hosts);

  // EventEmitters that broadcast monitor + breaker state to SSE subscribers.
  // Created BEFORE the breaker so we can wire onTransition on construction.
  const hostHealthEmitter = new EventEmitter();
  const circuitStateEmitter = new EventEmitter();
  // Unbounded subscriber set — SSE clients come and go.
  hostHealthEmitter.setMaxListeners(0);
  circuitStateEmitter.setMaxListeners(0);

  const breaker = createBreaker({
    onTransition: (hostId, providerId, state) => {
      const payload: CircuitStateTransition = { hostId, providerId, state };
      circuitStateEmitter.emit("transition", payload);
    },
  });
  const resolver = createResolver({ hosts, bindings, breaker });

  const monitor = createHostHealthMonitor(hosts, {
    onTransition: (event: HostHealthTransition) => {
      hostHealthEmitter.emit("transition", event);
    },
  });

  runtime = {
    resolver, hosts, bindings,
    hostHealthEmitter, circuitStateEmitter, monitor,
  };
  setVisionResolver(resolver);
  setResearchResolver(resolver);
  setSummarizerResolver(resolver);

  // Start the monitor only when we have at least one host to probe.
  if (hosts.list().length > 0) {
    monitor.start();
  }

  log.info(
    `Capabilities subsystem initialized (hosts=${hosts.list().length}, bindings=${Object.keys(bindings.getAll()).length})`,
  );
}

/** Test-only. Resets the singleton runtime. Stops the background monitor (if
 *  any) to avoid leaking timers across tests. Does NOT clear the provider
 *  registry — providers are module-level globals registered via side-effect
 *  import; clearing them would prevent subsequent `await import(...)` calls
 *  from re-running registration (ESM module cache). Tests that need an
 *  empty provider registry must call `_resetProvidersForTesting()` directly. */
export function _resetCapabilitiesForTesting(): void {
  if (runtime?.monitor) runtime.monitor.stop();
  runtime = null;
}

/** Test-only. Installs a pre-built runtime so route handlers (e.g.
 *  `/api/agents`) can call `getCapabilitiesRuntime()` without booting the
 *  full subsystem. Pass `null` to clear. */
export function _setCapabilitiesRuntimeForTesting(
  rt: CapabilitiesRuntime | null,
): void {
  runtime = rt;
}

/** Test-only. Re-export of the provider registry reset for tests that
 *  intentionally want to exercise the coverage-drift path. */
export { _resetProvidersForTesting };
