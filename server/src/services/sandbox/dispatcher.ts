/**
 * Sandbox backend dispatcher with transparent fallback.
 *
 * Picks a backend via probe.pickBackend(), executes the user opts there, and
 * — if the picked backend throws SandboxSetupError (its own setup failed,
 * not the user script) — transparently retries through the other backend.
 *
 * Setup errors warrant fallback (smolvm binary missing at runtime, image
 * pull failure, mount validation error). User-script errors (non-zero exit,
 * timeouts) propagate as normal SandboxExecResult — no fallback.
 */

import { createLogger } from "../../utils/logger.js";
import { LIMITS } from "../../config/limits.js";
import { BwrapBackend } from "./bwrapBackend.js";
import { SmolVmBackend } from "./smolvmBackend.js";
import { pickBackend, type SandboxBackendName } from "./probe.js";
import { SandboxSetupError, type SandboxBackend, type SandboxExecOpts, type SandboxExecResult } from "./sandboxBackend.js";

const log = createLogger("sandbox-dispatch");

const DEFAULT_BACKENDS: Record<SandboxBackendName, SandboxBackend> = {
  bwrap: new BwrapBackend(),
  smolvm: new SmolVmBackend(),
};

export interface SandboxOutcome {
  result: SandboxExecResult;
  backendUsed: SandboxBackendName;
  fallbackReason?: string;
}

export async function executeWithFallback(
  opts: SandboxExecOpts,
  backends: Record<SandboxBackendName, SandboxBackend> = DEFAULT_BACKENDS,
): Promise<SandboxOutcome> {
  const primary = await pickBackend(LIMITS.sandboxBackend);
  if (!primary) {
    throw new Error(
      "No sandbox backend available. Install bwrap (bubblewrap) or smolvm; " +
      "or set SANDBOX_BACKEND to a different backend.",
    );
  }

  try {
    const result = await backends[primary].execute(opts);
    return { result, backendUsed: primary };
  } catch (err) {
    // Only fall back when smolvm's setup failed (not user-script failure).
    // bwrap setup errors aren't recoverable here — there's no other backend
    // to fall back to that doesn't need the same kernel namespaces.
    if (err instanceof SandboxSetupError && primary === "smolvm") {
      log.warn(`sandbox-backend-fallback from=smolvm to=bwrap reason="${err.message}"`);
      const result = await backends.bwrap.execute(opts);
      return { result, backendUsed: "bwrap", fallbackReason: err.message };
    }
    throw err;
  }
}
