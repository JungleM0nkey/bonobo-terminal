#!/usr/bin/env bun
/**
 * dev-clean.ts — kill stale dev processes before starting `bun run dev`.
 *
 * Targets:
 *   - Backend            (PORT,         default 3000)
 *   - Vite dev server    (VITE_PORT,    default 5173)
 *   - ik_llama / llama-server (LLM_BASE_URL port, default 8080; localhost only)
 *   - Stray `llama-server` processes by name (catches non-default ports)
 *
 * Reuses the same kill semantics as the runtime port-guard so behavior is
 * consistent with what llamaManager.start() does at boot (SIGTERM → 6s grace →
 * SIGKILL — the long grace is for NVIDIA GPU memory release).
 *
 * Usage:
 *   bun run dev:clean              # cleanup + bun run dev   (via package.json)
 *   bun run scripts/dev-clean.ts   # cleanup only
 */

import {
  findPidsOnPort,
  killByPort,
} from "../server/src/services/llama/process/portGuard.js";

const SELF_PID = process.pid;

interface Target {
  name: string;
  port: number | null;
  note?: string;
}

function parseLlamaPort(): { port: number | null; note?: string } {
  const url = process.env.LLM_BASE_URL ?? "http://localhost:8080";
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { port: 8080, note: `invalid LLM_BASE_URL "${url}" — falling back to 8080` };
  }
  const host = parsed.hostname;
  if (host !== "localhost" && host !== "127.0.0.1" && host !== "::1") {
    return { port: null, note: `remote (${url}) — skipped` };
  }
  const port = parsed.port ? Number(parsed.port) : 8080;
  return { port };
}

function log(label: string, msg: string): void {
  console.log(`[dev-clean] ${label.padEnd(8)} ${msg}`);
}

async function sweepLlamaByName(): Promise<number> {
  let pids: number[] = [];
  try {
    const pg = Bun.spawn(["pgrep", "-f", "llama-server"], {
      stdout: "pipe",
      stderr: "pipe",
    });
    const out = await new Response(pg.stdout).text();
    await pg.exited;
    pids = out
      .trim()
      .split(/\s+/)
      .map((s) => parseInt(s, 10))
      .filter((n) => Number.isFinite(n) && n > 0 && n !== SELF_PID);
  } catch {
    return 0;
  }

  if (pids.length === 0) return 0;

  for (const p of pids) {
    try {
      process.kill(p, "SIGTERM");
    } catch {
      /* already gone */
    }
  }

  // Shorter grace than killByPort — these are usually already-killed-by-port
  // survivors or wedged instances on non-default ports.
  await new Promise<void>((r) => setTimeout(r, 1500));

  let alive = 0;
  for (const p of pids) {
    try {
      process.kill(p, 0);
      alive++;
      try {
        process.kill(p, "SIGKILL");
      } catch {
        /* race: died between probe and kill */
      }
    } catch {
      /* already dead */
    }
  }
  return pids.length;
}

async function cleanPort(t: Target): Promise<void> {
  if (t.port == null) {
    log(t.name, t.note ?? "skipped");
    return;
  }
  const pids = await findPidsOnPort(t.port);
  if (pids.length === 0) {
    log(t.name, `port ${t.port} already free`);
    return;
  }
  log(t.name, `port ${t.port} held by PID ${pids.join(", ")} — killing`);
  const first = await killByPort(t.port);
  log(t.name, `port ${t.port} ${first != null ? "cleaned" : "nothing to kill"}`);
}

async function main(): Promise<void> {
  const llama = parseLlamaPort();
  const targets: Target[] = [
    { name: "backend", port: Number(process.env.PORT) || 3000 },
    { name: "vite",    port: Number(process.env.VITE_PORT) || 5173 },
    { name: "llama",   port: llama.port, note: llama.note },
  ];

  for (const t of targets) {
    await cleanPort(t);
  }

  const llamaSwept = await sweepLlamaByName();
  if (llamaSwept > 0) {
    log("llama", `swept ${llamaSwept} stray llama-server process(es) by name`);
  }

  log("done", "ready to start dev");
}

await main();
