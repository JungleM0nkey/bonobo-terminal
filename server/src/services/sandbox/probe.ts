/**
 * Sandbox backend probe + selector.
 *
 * Decides at runtime whether to use SmolVM (microVM) or bwrap (namespace
 * sandbox) for the run_code tool. Called by runCode.ts on first request; the
 * decision is cached for the process lifetime.
 *
 * Override precedence (highest wins):
 *   1. SANDBOX_BACKEND env var (auto | smolvm | bwrap)
 *   2. `override` arg (passed in from limits.json by the caller)
 *   3. auto: smolvm if probe passes, else bwrap, else null
 *
 * Tests inject custom probe functions via the `probes` arg of `pickBackend`;
 * `resetSandboxProbeCache()` clears the module-level decision cache.
 */

import { existsSync } from "fs";
import { homedir } from "os";
import { join } from "path";
import { createLogger } from "../../utils/logger.js";
import { probeBwrap } from "../../config/sandboxPolicy.js";

const log = createLogger("sandbox-probe");

export type SandboxBackendName = "smolvm" | "bwrap";
export type SandboxBackendOverride = "auto" | SandboxBackendName;

export interface SandboxProbeFns {
  smolvm: () => Promise<boolean>;
  bwrap: () => Promise<boolean>;
}

export interface SandboxProbeResult {
  smolvm: boolean;
  bwrap: boolean;
}

// ---------------------------------------------------------------------------
// SmolVM probe
// ---------------------------------------------------------------------------

/**
 * Probe SmolVM availability:
 *   1. `smolvm --version` exits 0
 *   2. agent-rootfs exists at the bundle path SmolVM looks for at runtime
 *
 * Both checks are required — having the binary without the rootfs would
 * fail loudly on the first `machine run` call, which is a worse UX than
 * failing probe and falling through to bwrap.
 *
 * `SMOLVM_BUNDLE_DIR` env overrides the bundle path (matches the installer).
 */
export async function probeSmolvm(): Promise<boolean> {
  try {
    const proc = Bun.spawn(["smolvm", "--version"], {
      stdout: "ignore",
      stderr: "ignore",
    });
    const exitCode = await proc.exited;
    if (exitCode !== 0) return false;
  } catch {
    // binary not on PATH
    return false;
  }

  const bundleDir = process.env.SMOLVM_BUNDLE_DIR ?? join(homedir(), ".local", "share", "smolvm");
  const rootfsPath = join(bundleDir, "agent-rootfs");
  if (!existsSync(rootfsPath)) {
    log.warn(`smolvm binary on PATH but agent-rootfs missing at ${rootfsPath} — treating as unavailable`);
    return false;
  }

  return true;
}

const defaultProbes: SandboxProbeFns = {
  smolvm: probeSmolvm,
  bwrap: probeBwrap,
};

// ---------------------------------------------------------------------------
// Backend selector
// ---------------------------------------------------------------------------

let cachedDecision: SandboxBackendName | null | undefined = undefined;

function normalizeOverride(v: string | undefined): SandboxBackendOverride {
  const s = v?.toLowerCase();
  if (s === "smolvm" || s === "bwrap" || s === "auto") return s;
  return "auto";
}

export async function probeSandboxBackends(
  probes: SandboxProbeFns = defaultProbes,
): Promise<SandboxProbeResult> {
  const [smolvm, bwrap] = await Promise.all([probes.smolvm(), probes.bwrap()]);
  return { smolvm, bwrap };
}

export async function pickBackend(
  limitsOverride?: string,
  probes: SandboxProbeFns = defaultProbes,
): Promise<SandboxBackendName | null> {
  if (cachedDecision !== undefined) return cachedDecision;

  const envOverride = normalizeOverride(process.env.SANDBOX_BACKEND);
  const jsonOverride = normalizeOverride(limitsOverride);
  // env beats limits.json beats auto
  const sel: SandboxBackendOverride = envOverride !== "auto" ? envOverride : jsonOverride;

  const probe = await probeSandboxBackends(probes);

  let chosen: SandboxBackendName | null;
  let reason: string;

  if (sel === "smolvm") {
    chosen = probe.smolvm ? "smolvm" : null;
    reason = probe.smolvm ? "override:smolvm" : "override:smolvm-probe-failed";
  } else if (sel === "bwrap") {
    chosen = probe.bwrap ? "bwrap" : null;
    reason = probe.bwrap ? "override:bwrap" : "override:bwrap-probe-failed";
  } else if (probe.smolvm) {
    chosen = "smolvm";
    reason = "auto:smolvm-preferred";
  } else if (probe.bwrap) {
    chosen = "bwrap";
    reason = "auto:smolvm-unavailable-fallback-bwrap";
  } else {
    chosen = null;
    reason = "auto:no-backend-available";
  }

  log.info(`sandbox-backend-selected backend=${chosen ?? "none"} reason=${reason}`);
  cachedDecision = chosen;
  return chosen;
}

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------

/** Reset the cached decision (test-only). */
export function resetSandboxProbeCache(): void {
  cachedDecision = undefined;
}
