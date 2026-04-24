/**
 * SmolVmBackend — libkrun microVM sandbox for run_code (Phase 2 pilot).
 *
 * ## Virtiofs directory-only constraint
 * SmolVM's volume mounts (-v HOST:GUEST[:ro]) are virtiofs-backed and can
 * ONLY mount directories — not single files. This differs from bwrap's
 * --ro-bind which handles both. To keep the run_code contract identical,
 * the backend stages each invocation into a scratch dir with subtrees per
 * mount target:
 *
 *   $stage/sandbox/script.<ext>   ← copied from opts.scriptPath
 *   $stage/input/<basename>       ← copied from each opts.inputs entry
 *
 * We then mount the parent directory. The stage dir is cleaned up in
 * finally.
 *
 * ## Sensitive-file masking divergence
 * bwrap masks .env / .auth-token / credentials.json in the CWD mount by
 * overlaying /dev/null per-file. virtiofs can't do per-file overlays, so
 * the smolvm backend mounts the cwd ro *without* per-file masks. The files
 * are readable inside the guest. Mitigating factors:
 *   - Guest has no outbound network by default; leakage path is stdout
 *     → tool result → chat stream → user-visible.
 *   - Single-user system today; model has no independent exfiltration.
 * Phase E observation period will confirm whether this is acceptable or
 * warrants a pre-staged sanitized CWD mirror (more expensive, more complex).
 *
 * ## Stdout prologue
 * SmolVM prepends two info lines to stdout ("Starting ephemeral machine...\n
 * Pulling image ... done.\n"). We strip that prefix so user script output
 * is clean. When the format changes we notice immediately (test fails).
 *
 * ## Timeout
 * SmolVM exposes `--timeout DURATION`; on expiry the container exits 124
 * and writes `container timed out after Xms` to stderr. We combine both
 * signals to disambiguate from user scripts that legitimately exit 124.
 * Parent-side SIGKILL timer is belt-and-suspenders against smolvm-bin itself
 * hanging past the declared timeout.
 */

import { basename, extname, join } from "path";
import { mkdtempSync, mkdirSync, copyFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { createLogger } from "../../utils/logger.js";
import { LANGUAGE_IMAGES } from "./sandboxImages.js";
import { trackPid, untrackPid } from "./pidTracker.js";
import { SandboxSetupError } from "./sandboxBackend.js";
import type { SandboxBackend, SandboxExecOpts, SandboxExecResult } from "./sandboxBackend.js";
import { getErrorMessage } from "../../utils/errorMessage.js";

const log = createLogger("sandbox-smolvm");

const SMOLVM_BIN = process.env.SMOLVM_BIN ?? "smolvm";

/** Smolvm's info-line prologue on stdout. Always 2 lines. */
const SMOLVM_STDOUT_PREFIX = /^Starting ephemeral machine\.\.\.\n(?:Pulling image [^\n]*?done\.[ \t]*\n)/;

/**
 * Dedup basenames when multiple inputs collide (foo.txt + dir/foo.txt).
 * Matches the strategy in buildBwrapArgs exactly.
 */
export function uniqueBasenames(inputs: readonly string[]): Array<{ host: string; guestName: string }> {
  const used = new Set<string>();
  const out: Array<{ host: string; guestName: string }> = [];
  for (const host of inputs) {
    let name = basename(host);
    if (used.has(name)) {
      const dotIdx = name.lastIndexOf(".");
      const stem = dotIdx > 0 ? name.slice(0, dotIdx) : name;
      const ext = dotIdx > 0 ? name.slice(dotIdx) : "";
      let i = 2;
      while (used.has(`${stem}_${i}${ext}`)) i++;
      name = `${stem}_${i}${ext}`;
    }
    used.add(name);
    out.push({ host, guestName: name });
  }
  return out;
}

/**
 * Layout a staging dir so virtiofs can mount whole directories.
 * Returns host paths to mount + the guest-side script filename.
 *
 * Exported for testing.
 */
export interface StagedLayout {
  stageDir: string;
  sandboxDir: string;       // → /sandbox:ro
  inputDir: string | null;  // → /input:ro  (null when opts.inputs is empty)
  scriptFileName: string;   // e.g. "script.py" — inside /sandbox/
}
export function stageForSmolvm(opts: Pick<SandboxExecOpts, "scriptPath" | "inputs">): StagedLayout {
  const stageDir = mkdtempSync(join(tmpdir(), "smolvm-stage-"));
  const sandboxDir = join(stageDir, "sandbox");
  mkdirSync(sandboxDir);

  const scriptFileName = `script${extname(opts.scriptPath)}`;
  copyFileSync(opts.scriptPath, join(sandboxDir, scriptFileName));

  let inputDir: string | null = null;
  if (opts.inputs.length > 0) {
    inputDir = join(stageDir, "input");
    mkdirSync(inputDir);
    for (const { host, guestName } of uniqueBasenames(opts.inputs)) {
      copyFileSync(host, join(inputDir, guestName));
    }
  }
  return { stageDir, sandboxDir, inputDir, scriptFileName };
}

export function buildSmolvmArgs(opts: SandboxExecOpts, layout: StagedLayout): string[] {
  const imageSpec = LANGUAGE_IMAGES[opts.language];
  if (!imageSpec) throw new Error(`No smolvm image configured for language ${opts.language}`);

  const scriptGuestPath = `/sandbox/${layout.scriptFileName}`;

  const args: string[] = [
    "machine", "run",
    "--image", imageSpec.image,
    "--mem", String(opts.memoryLimitMb),
    "--timeout", `${opts.timeoutMs}ms`,
    "-v", `${layout.sandboxDir}:/sandbox:ro`,
    "-v", `${opts.scratchDir}:/output`,
  ];

  if (layout.inputDir) {
    args.push("-v", `${layout.inputDir}:/input:ro`);
    args.push("-w", "/sandbox");
  } else if (opts.cwd) {
    // NB: no per-file sensitive masking here — virtiofs limitation.
    // See file header "Sensitive-file masking divergence".
    args.push("-v", `${opts.cwd}:/workspace:ro`);
    args.push("-w", "/workspace");
  } else {
    args.push("-w", "/sandbox");
  }

  args.push("--", ...imageSpec.argv, scriptGuestPath);
  return args;
}

/** Strip smolvm's info-line prologue from stdout. No-op if prefix absent. */
export function stripSmolvmStdoutPrefix(raw: string): string {
  return raw.replace(SMOLVM_STDOUT_PREFIX, "");
}

export class SmolVmBackend implements SandboxBackend {
  readonly name = "smolvm" as const;

  async execute(opts: SandboxExecOpts): Promise<SandboxExecResult> {
    const layout = stageForSmolvm(opts);
    try {
      const argv = [SMOLVM_BIN, ...buildSmolvmArgs(opts, layout)];

      log.info(`spawn: language=${opts.language} image=${LANGUAGE_IMAGES[opts.language]?.image} timeoutMs=${opts.timeoutMs} memMb=${opts.memoryLimitMb}`);

      let proc;
      try {
        proc = Bun.spawn(argv, { stdout: "pipe", stderr: "pipe" });
      } catch (err) {
        // ENOENT (smolvm not on PATH) or other spawn failure — backend can't run.
        throw new SandboxSetupError(`smolvm spawn failed: ${getErrorMessage(err)}`, err);
      }
      const pid = proc.pid;
      trackPid(pid);

      // Belt-and-suspenders parent timer in case smolvm-bin itself hangs past --timeout.
      const parentTimerMs = opts.timeoutMs + 5_000;
      let parentTimerFired = false;
      const parentTimer = setTimeout(() => {
        parentTimerFired = true;
        try { proc.kill("SIGKILL"); } catch { /* already dead */ }
        log.warn(`smolvm-bin PID ${pid} failed to honour --timeout; parent SIGKILL fired after ${parentTimerMs}ms`);
      }, parentTimerMs);

      try {
        const stdoutStream = proc.stdout as ReadableStream<Uint8Array>;
        const stderrStream = proc.stderr as ReadableStream<Uint8Array>;
        const [rawStdout, rawStderr] = await Promise.all([
          new Response(stdoutStream).text(),
          new Response(stderrStream).text(),
        ]);
        const exitCode = await proc.exited;

        // SmolVM signals timeout via exit 124 AND a trailing line on stderr.
        // Double signal disambiguates from user scripts that return 124.
        const timedOut = parentTimerFired
          || (exitCode === 124 && /container timed out after \d+ms/.test(rawStderr));

        const userStdout = stripSmolvmStdoutPrefix(rawStdout);

        // Smolvm-wrapper setup error: non-zero exit, no user stdout, stderr
        // starts with smolvm's own "Error:" prefix, and not a timeout. Caller
        // can fall back to bwrap.
        if (
          !timedOut &&
          exitCode !== 0 &&
          userStdout === "" &&
          rawStderr.startsWith("Error:")
        ) {
          const firstLine = rawStderr.split("\n", 1)[0];
          throw new SandboxSetupError(`smolvm wrapper error: ${firstLine}`);
        }

        return { stdout: userStdout, stderr: rawStderr, exitCode, timedOut };
      } finally {
        clearTimeout(parentTimer);
        untrackPid(pid);
      }
    } finally {
      try { rmSync(layout.stageDir, { recursive: true, force: true }); }
      catch { /* best-effort stage cleanup */ }
    }
  }
}
