/**
 * exitCodeScanner — pattern-matches dev-server log lines for
 * missing-dependency signals and emits a one-shot Suggestion per signal
 * so the UI can surface "Run `bun install`?" chips.
 *
 * Pure subscriber over the runner's LogBuffer; never spawns or mutates the
 * runner process. Debounces duplicate matches within DEDUPE_WINDOW_MS so a
 * looping log doesn't flood the UI.
 */
import type { LogBuffer } from "./logBuffer.js";
import type { RunConfig } from "./runnerStore.js";

export interface Suggestion {
  kind: "install-dep";
  framework: string;
  command: string;
  hint: string;
  ts: number;
}

export type Framework = NonNullable<RunConfig["framework"]>;

export interface ExitCodeScannerHandle {
  dispose: () => void;
}

const DEDUPE_WINDOW_MS = 5_000;

// ---------------------------------------------------------------------------
// Framework → patterns + install command
// ---------------------------------------------------------------------------

interface FrameworkRule {
  patterns: RegExp[];
  command: string;
}

// JS-side: bun/pnpm/npm all share the same missing-module signal surface
// (Cannot find module / MODULE_NOT_FOUND / shell command-not-found). The
// command differs per package manager.
const JS_PATTERNS: RegExp[] = [
  /command not found.*\b(bun|pnpm|npm|node|yarn)\b/i,
  /Cannot find module/i,
  /MODULE_NOT_FOUND/,
  /sh: \d+: \S+: not found/,
];

// Python frameworks share ModuleNotFoundError / ImportError signals.
const PY_PATTERNS: RegExp[] = [
  /ModuleNotFoundError: No module named/,
  /ImportError: cannot import name/,
];

const RULES: Record<string, FrameworkRule> = {
  bun:     { patterns: JS_PATTERNS, command: "bun install" },
  pnpm:    { patterns: JS_PATTERNS, command: "pnpm install" },
  npm:     { patterns: JS_PATTERNS, command: "npm install" },
  flask:   { patterns: PY_PATTERNS, command: "pip install -r requirements.txt" },
  fastapi: { patterns: PY_PATTERNS, command: "pip install -r requirements.txt" },
  django:  { patterns: PY_PATTERNS, command: "pip install -r requirements.txt" },
};

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

/**
 * Subscribe to `logBuffer` and emit a Suggestion the first time the runner's
 * logs match a missing-dependency pattern for `framework`. Duplicate matches
 * within ~5 s are debounced. Unknown / "other" frameworks are a no-op.
 *
 * `now` is injectable for deterministic tests.
 */
export function createExitCodeScanner(
  logBuffer: LogBuffer,
  framework: Framework | undefined,
  onSuggestion: (s: Suggestion) => void,
  now: () => number = Date.now,
): ExitCodeScannerHandle {
  const rule = framework ? RULES[framework] : undefined;
  if (!rule) return { dispose: () => { /* no-op */ } };

  let lastEmitTs = 0;

  const unsub = logBuffer.subscribe((ev) => {
    if (ev.type !== "log") return;
    const line = ev.entry.line;
    let matched = false;
    for (const re of rule.patterns) {
      if (re.test(line)) { matched = true; break; }
    }
    if (!matched) return;

    const ts = now();
    if (ts - lastEmitTs < DEDUPE_WINDOW_MS) return;
    lastEmitTs = ts;

    onSuggestion({
      kind: "install-dep",
      framework: framework as string,
      command: rule.command,
      hint: `Missing dependency detected. Run \`${rule.command}\` and restart?`,
      ts,
    });
  });

  return { dispose: () => unsub() };
}
