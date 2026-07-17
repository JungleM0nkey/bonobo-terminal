#!/usr/bin/env bun
/**
 * bonobo-desktop-watchdog — detect and reap an orphaned llama-server left
 * behind when the Tauri desktop app's GUI process (the "sidecar" that spawns
 * the bonobo backend) dies without a graceful shutdown.
 *
 * The owner marker this script reads (`services/llama/process/ownerMarker.ts`)
 * is written by the Rust desktop app at spawn time — that write-site lands in
 * Phase 5 (see docs/roadmaps/desktop-app-tauri-v2.md). This script only
 * CONSUMES the marker; it never writes it in production (mirrors
 * apehost-connect's watchdog.rs's own top-of-file framing: the watchdog
 * trusts, but does not own, the marker format).
 *
 * Usage:
 *   bun run scripts/bonobo-desktop-watchdog.ts --once            # single evaluation, exit
 *   bun run scripts/bonobo-desktop-watchdog.ts                   # continuous loop (systemd service mode)
 *   bun run scripts/bonobo-desktop-watchdog.ts --interval-sec 30 # override loop interval (default 15s)
 *   bun run scripts/bonobo-desktop-watchdog.ts --reap-idle 5     # only reap llama-server idle >=5min (default 0)
 *   bun run scripts/bonobo-desktop-watchdog.ts --json            # machine-readable output
 *
 * Exit codes (mirroring watchdog.rs's documented convention, adapted to
 * bonobo's terms): 0 = healthy or no marker, 1 = error, 2 = orphan detected
 * (and reaped, if any llama-server processes were reapable).
 */
import { readlinkSync, readFileSync } from "node:fs";
import { readOwnerMarker, type ReadOwnerMarker } from "../src/services/llama/process/ownerMarker.js";
import { planDesktopReap, type DesktopWatchdogPlan } from "../src/services/llama/process/desktopWatchdog.js";
import { sh, collectProcs } from "./lib/procCollect.js";

/** SIGTERM->SIGKILL grace, matching portGuard.KILL_GRACE_MS / llama-orphan-watchdog's KILL_GRACE_MS (GPU release time). */
const KILL_GRACE_MS = 6000;
const DEFAULT_INTERVAL_SEC = 15;

const args = process.argv.slice(2);
const JSON_OUT = args.includes("--json");
const ONCE = args.includes("--once");
const REAP_IDLE_MIN = (() => {
  const i = args.indexOf("--reap-idle");
  if (i === -1) return 0;
  const v = Number.parseInt(args[i + 1] ?? "", 10);
  return Number.isFinite(v) && v >= 0 ? v : 0;
})();
const INTERVAL_SEC = (() => {
  const i = args.indexOf("--interval-sec");
  if (i === -1) return DEFAULT_INTERVAL_SEC;
  const v = Number.parseInt(args[i + 1] ?? "", 10);
  return Number.isFinite(v) && v > 0 ? v : DEFAULT_INTERVAL_SEC;
})();

/** Strip the " (deleted)" suffix a dev rebuild leaves on a still-running exe's /proc symlink. */
function stripDeletedSuffix(exe: string): string {
  return exe.replace(/ \(deleted\)$/, "");
}

/** Read /proc/<pid>/exe, treating any error (ENOENT, EACCES, ESRCH, ...) as not-alive. */
function procExe(pid: number): string | null {
  try {
    return readlinkSync(`/proc/${pid}/exe`);
  } catch {
    return null;
  }
}

/** True if /proc/<pid>/status reports State: Z (zombie). */
function isZombie(pid: number): boolean {
  try {
    const status = readFileSync(`/proc/${pid}/status`, "utf8");
    const line = status.split("\n").find((l) => l.startsWith("State:"));
    return !!line && /\bZ\b/.test(line);
  } catch {
    return false;
  }
}

function resolveOwnerAlive(marker: ReadOwnerMarker): boolean {
  if (marker.pid === null || marker.exe === null) return false;
  const exe = procExe(marker.pid);
  if (exe === null) return false;
  if (stripDeletedSuffix(exe) !== marker.exe) return false;
  if (isZombie(marker.pid)) return false;
  return true;
}

/** Scan for any OTHER live process (not marker.pid) whose /proc/<pid>/exe matches marker.exe. */
function resolveAnotherInstanceAlive(marker: ReadOwnerMarker): boolean {
  if (marker.exe === null) return false;
  const out = sh(["ps", "-eo", "pid="]);
  for (const line of out.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const pid = Number.parseInt(trimmed, 10);
    if (!Number.isFinite(pid) || pid === marker.pid) continue;
    const exe = procExe(pid);
    if (exe !== null && stripDeletedSuffix(exe) === marker.exe && !isZombie(pid)) {
      return true;
    }
  }
  return false;
}

function reap(pids: number[]): number[] {
  const reaped: number[] = [];
  for (const pid of pids) {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      /* already dead */
    }
  }
  if (pids.length === 0) return reaped;
  Bun.sleepSync(KILL_GRACE_MS);
  for (const pid of pids) {
    try {
      process.kill(pid, 0); // still alive?
      process.kill(pid, "SIGKILL");
    } catch {
      /* exited cleanly on SIGTERM, or was already gone */
    }
    reaped.push(pid);
  }
  return reaped;
}

function evaluateOnce(): { plan: DesktopWatchdogPlan; reaped: number[] } {
  const marker = readOwnerMarker();

  let ownerAlive = false;
  let anotherInstanceAlive = false;
  if (marker && marker.mode === "gui" && marker.pid !== null && marker.exe !== null) {
    ownerAlive = resolveOwnerAlive(marker);
    if (!ownerAlive) anotherInstanceAlive = resolveAnotherInstanceAlive(marker);
  }

  const procs = collectProcs();
  const plan = planDesktopReap(
    { marker, ownerAlive, anotherInstanceAlive },
    procs,
    { minIdleSec: REAP_IDLE_MIN * 60 },
  );

  const toReapPids = [
    ...plan.llamaToReap.map((p) => p.pid),
    ...(plan.sidecarToReap !== null ? [plan.sidecarToReap] : []),
  ];
  const reaped = toReapPids.length > 0 ? reap(toReapPids) : [];

  return { plan, reaped };
}

function runOnce(): number {
  const { plan, reaped } = evaluateOnce();

  if (JSON_OUT) {
    console.log(JSON.stringify({ ownerVerdict: plan.ownerVerdict, reaped }, null, 2));
  } else {
    console.log(`owner verdict: ${plan.ownerVerdict.kind}`);
    if (plan.ownerVerdict.kind === "healthy") {
      console.log(`  reason: ${plan.ownerVerdict.reason}`);
    }
    const reapedLlama = plan.llamaToReap
      .map((p) => p.pid)
      .filter((pid) => reaped.includes(pid));
    const reapedSidecar = plan.sidecarToReap !== null && reaped.includes(plan.sidecarToReap);
    if (reapedLlama.length) {
      console.log(`reaped llama-server pid(s): ${reapedLlama.join(", ")}`);
    }
    if (reapedSidecar) {
      console.log(`reaped orphaned sidecar pid: ${plan.sidecarToReap}`);
    }
    if (!reaped.length && plan.ownerVerdict.kind === "orphan") {
      console.log("orphan owner, but no reapable processes found.");
    }
  }

  if (plan.ownerVerdict.kind === "orphan") return 2;
  return 0;
}

function main(): void {
  if (ONCE) {
    process.exit(runOnce());
  }

  // Continuous loop mode (systemd service). Errors from a single iteration
  // are logged and swallowed so the loop keeps running; systemd's own
  // Restart=on-failure only applies if the whole process exits.
  console.log(
    `bonobo-desktop-watchdog: continuous mode, interval=${INTERVAL_SEC}s, reap-idle=${REAP_IDLE_MIN}m`,
  );
  const tick = () => {
    try {
      runOnce();
    } catch (err) {
      console.error("bonobo-desktop-watchdog: iteration error:", err);
    }
  };
  tick();
  setInterval(tick, INTERVAL_SEC * 1000);
}

try {
  main();
} catch (err) {
  console.error("bonobo-desktop-watchdog: fatal error:", err);
  process.exit(1);
}
