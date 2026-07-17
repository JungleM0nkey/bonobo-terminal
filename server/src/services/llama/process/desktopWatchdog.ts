/**
 * Desktop watchdog decision module — reworks apehost-connect's marker-based
 * orphan decision table (see docs/roadmaps/desktop-app-tauri-v2.md, Phase 4
 * point 3) to reason about a process TREE (Tauri-spawned sidecar -> possibly
 * a spawned llama-server child) rather than a single binary-state resource.
 *
 * Deliberately pure: liveness checks (/proc reads, ps output) are the CLI
 * wrapper's job, not this module's — this module only classifies already-
 * collected facts, so it is fully unit-testable without spawning anything.
 */
import {
  classifyLlamaProcs,
  reapableOrphans,
  olderThan,
  type ProcInfo,
} from "./orphanWatchdog.js";
import type { ReadOwnerMarker } from "./ownerMarker.js";

export type OwnerVerdict =
  | { kind: "no-marker" }
  | { kind: "healthy"; reason: string }
  | { kind: "orphan" };

export interface OwnerVerdictInputs {
  marker: ReadOwnerMarker | null;
  /** Whether marker.pid is alive AND still runs marker.exe (caller resolves
   *  /proc/<pid>/exe, handling the " (deleted)" suffix a dev rebuild leaves). */
  ownerAlive: boolean;
  /** Whether some other live process runs the same exe (restart-adopted case). */
  anotherInstanceAlive: boolean;
}

export function evaluateOwner(inputs: OwnerVerdictInputs): OwnerVerdict {
  const { marker, ownerAlive, anotherInstanceAlive } = inputs;
  if (!marker) return { kind: "no-marker" };
  if (marker.mode !== "gui") {
    return { kind: "healthy", reason: `${marker.mode || "unknown"} session, intentional` };
  }
  if (marker.pid === null || marker.exe === null) {
    return { kind: "healthy", reason: "marker incomplete, left alone" };
  }
  if (ownerAlive) return { kind: "healthy", reason: "owner process alive" };
  if (anotherInstanceAlive) return { kind: "healthy", reason: "another app instance alive" };
  return { kind: "orphan" };
}

export interface DesktopWatchdogPlan {
  ownerVerdict: OwnerVerdict;
  /** llama-server procs safe to reap right now — empty unless ownerVerdict is
   *  "orphan" AND the proc has been idle past minIdleSec (see olderThan()),
   *  matching the existing dev-mode watchdog's age-gated grace period so an
   *  intentionally-detached (for reuse) llama-server is never blind-killed. */
  llamaToReap: ProcInfo[];
  /** The orphaned sidecar's own PID (marker.pid), safe to reap immediately and
   *  unconditionally whenever ownerVerdict is "orphan" — unlike llamaToReap,
   *  there is no "intentionally detached for reuse" scenario for the sidecar
   *  itself once its only possible owner (the Tauri app) is confirmed gone,
   *  so no age gate applies here. null whenever ownerVerdict is not "orphan". */
  sidecarToReap: number | null;
}

export function planDesktopReap(
  inputs: OwnerVerdictInputs,
  procs: ProcInfo[],
  opts: { minIdleSec: number },
): DesktopWatchdogPlan {
  const ownerVerdict = evaluateOwner(inputs);
  if (ownerVerdict.kind !== "orphan") {
    return { ownerVerdict, llamaToReap: [], sidecarToReap: null };
  }
  // The sidecar itself is gone, so from llama-server's perspective there is no
  // live bonobo backend that could have adopted it via probe().
  const classified = classifyLlamaProcs(procs, { livePids: [] });
  const reapable = reapableOrphans(classified, /* liveBackendExists */ false);
  // evaluateOwner only ever returns "orphan" after confirming marker !== null
  // and marker.pid !== null (see its own guard order above) — safe assert.
  const sidecarToReap = inputs.marker!.pid!;
  return {
    ownerVerdict,
    llamaToReap: olderThan(reapable, opts.minIdleSec),
    sidecarToReap,
  };
}
