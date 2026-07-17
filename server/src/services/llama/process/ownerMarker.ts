/**
 * Owner-marker file — adapted from apehost-connect's tunnel ownership marker
 * (~/apehost-connect/client/src-tauri/src/tunnel.rs), NOT ported verbatim:
 * apehost's marker lives under root-owned /run/apehost-connect/ because its
 * privileged bring-up script creates that directory as root. Bonobo's watchdog
 * needs no privilege escalation (see docs/roadmaps/desktop-app-tauri-v2.md,
 * Phase 4 point 2), so the marker instead lives under XDG_RUNTIME_DIR — a
 * user-owned tmpfs any systemd session already provides — falling back to a
 * per-uid tmpdir path when XDG_RUNTIME_DIR is absent (confirmed possible under
 * a stripped .desktop-launch environment by Phase 3's sandbox-degradation work).
 *
 * The actual write-at-spawn-time call site for the real desktop app is Rust
 * code Phase 5 adds (see roadmap); this module's writer exists so the format
 * is testable now and so Phase 5's Rust writer has an exact spec to match.
 */
import { mkdirSync, writeFileSync, renameSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const MAX_FIELD_LEN = 128;
const FIELD_ALLOWED_RE = /[A-Za-z0-9._\-/@:]/;

function sanitizeField(value: string): string {
  let out = "";
  for (const ch of value) {
    if (out.length >= MAX_FIELD_LEN) break;
    if (FIELD_ALLOWED_RE.test(ch)) out += ch;
  }
  return out;
}

export function markerDir(): string {
  const base =
    process.env.XDG_RUNTIME_DIR ||
    join(tmpdir(), `bonobo-terminal-${typeof process.getuid === "function" ? process.getuid() : "user"}`);
  return join(base, "bonobo-terminal");
}

export function markerPath(): string {
  return join(markerDir(), "owner");
}

export interface OwnerMarkerFields {
  mode: "gui";
  pid: number;
  exe: string;
  user: string;
}

export function writeOwnerMarker(fields: OwnerMarkerFields): void {
  const dir = markerDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const contents =
    [
      `mode=${sanitizeField(fields.mode)}`,
      `pid=${fields.pid}`,
      `exe=${sanitizeField(fields.exe)}`,
      `user=${sanitizeField(fields.user)}`,
      `started_at=${Math.floor(Date.now() / 1000)}`,
    ].join("\n") + "\n";
  const target = markerPath();
  const tmp = `${target}.tmp`;
  writeFileSync(tmp, contents, { mode: 0o644 });
  renameSync(tmp, target);
}

export interface ReadOwnerMarker {
  mode: string;
  pid: number | null;
  exe: string | null;
}

export function readOwnerMarker(): ReadOwnerMarker | null {
  let text: string;
  try {
    text = readFileSync(markerPath(), "utf8");
  } catch {
    return null;
  }
  const field = (key: string): string | undefined => {
    const line = text.split("\n").find((l) => l.startsWith(`${key}=`));
    return line ? line.slice(key.length + 1).trim() : undefined;
  };
  const pidStr = field("pid");
  const pid = pidStr ? Number.parseInt(pidStr, 10) : NaN;
  const exe = field("exe");
  return {
    mode: field("mode") ?? "",
    pid: Number.isFinite(pid) ? pid : null,
    exe: exe && exe.length > 0 ? exe : null,
  };
}
