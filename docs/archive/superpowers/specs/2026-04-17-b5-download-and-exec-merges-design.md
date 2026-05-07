# B5 — Download & Exec Merges

**Date:** 2026-04-17
**Status:** Design
**Parent audit:** 2026-04-17 built-in tool audit conversation.
**Related bundles:** B1 (removals + exec_tool_chain hardening) shipped; B2/B3/B4 pending.

## Summary

B5 is the fourth of five themed bundles decomposing the 2026-04-17 built-in tool audit. It delivers two independent-but-thematically-related merges:

1. **Downloads:** `download_youtube` + `download_deviantart` collapse into `download_media(url, site?, options?)`. `download_file` (generic HTTP) stays unchanged. Site auto-detected from URL hostname with explicit override.
2. **Exec:** `batch_commands` folds into `exec_script`, which gains a dual-shape signature (one-of `script: string` or `commands: string[]`, plus optional `stop_on_error`). `exec_command` (sole sudo path) stays.

Tool-name migration is **hard rename + CHANGELOG** — same policy as B1. Models re-learn tool names from the system prompt on the next round; in-flight references to old names return `tool not found` and self-correct.

Out of scope: `download_file` redesign, new site parsers, MCP-tool consolidation, other audit bundles.

## Goals

- Reduce the local 16-tool budget pressure by collapsing four tool slots to two (net −2).
- Simplify model tool-selection: `download_media` auto-detects site; `exec_script` absorbs batch-command semantics under one name.
- Preserve both usability affordances today's tools provide: per-site download dispatch, and per-command structured output for arrays.

## Non-goals

- No behavior change for `download_file` or `exec_command`.
- No new site dispatchers (YouTube + DeviantArt only for now; add more when needed).
- No deprecation window or feature flag. Single-user local app.

---

## Section 1 — `download_media`

### Rationale

The audit found `download_youtube` and `download_deviantart` are ~210 and ~183 LOC respectively, but ~60% of each is identical scaffolding: error parsing, file registration, progress throttling, MCP fallback selection. Only the parsers (yt-dlp progress regex vs gallery-dl JSON) and the command-build logic differ.

Merging gives us one tool with site-based dispatch. The shared scaffolding lives in `downloadMedia.ts`; site-specific logic lives in small dispatcher modules.

### Tool definition

```jsonc
{
  "name": "download_media",
  "description": "Download media from a supported site (YouTube, DeviantArt). URL-based auto-detection; explicit site override for proxied/alternate frontends.",
  "parameters": {
    "type": "object",
    "properties": {
      "url":     { "type": "string", "description": "URL to download from" },
      "site":    { "type": "string", "enum": ["youtube", "deviantart"], "description": "Optional override; auto-detected from URL hostname if omitted" },
      "limit":   { "type": "integer", "description": "Optional cap on items for albums/playlists" },
      "options": { "type": "object", "additionalProperties": true, "description": "Site-specific options (e.g., { format: \"best\", range: \"1-10\" })" }
    },
    "required": ["url"]
  },
  "riskTier": "execute"
}
```

### Site detection rules

New file: `server/src/tools/download/siteDetect.ts`.

```ts
export function detectSite(url: string): "youtube" | "deviantart" | null {
  let host: string;
  try { host = new URL(url).hostname.toLowerCase(); } catch { return null; }

  if (/^(www\.|m\.|music\.)?youtube\.com$/.test(host) || host === "youtu.be") return "youtube";
  if (host === "deviantart.com" || host.endsWith(".deviantart.com")) return "deviantart";
  return null;
}
```

`download_media` calls `detectSite(url)` first. If `args.site` is set, it wins. If neither yields a site, the tool returns an error listing supported sites.

### Module layout

| File | Responsibility |
|------|----------------|
| `server/src/tools/download/downloadMedia.ts` | Top-level handler: registers `download_media`, resolves site, dispatches, wraps common error handling + file registration. |
| `server/src/tools/download/siteDetect.ts` | Pure URL → site mapper. |
| `server/src/tools/download/youtubeDispatch.ts` | yt-dlp command build + stdout parsing, MeTube fallback. Extracted from today's `downloadYoutube.ts`. |
| `server/src/tools/download/deviantartDispatch.ts` | gallery-dl command build + stdout parsing. Extracted from today's `downloadDeviantart.ts`. |

Each dispatcher exports a `dispatch(url, options, ctx): Promise<string>` signature. The handler adapts the site enum to the right call.

### Error cases

- Unknown site (no auto-detection, no override): return `Error: URL is not from a supported site. Supported: youtube, deviantart. Override with site="..." if using a proxied frontend.`
- Override's site doesn't match auto-detected site: prefer override, proceed. (No warning — the override is the escape hatch for proxied URLs.)
- Playlist / large-album URLs without `limit`: preserve today's behavior from each dispatcher (YouTube enforces `--no-playlist` by default; DeviantArt requires explicit confirmation for full galleries).

### Risk tier

`execute` — same as today for both old tools. The `commandRisk.ts` table loses `download_deviantart` and `download_youtube` entries, gains `download_media: "execute"`.

---

## Section 2 — `exec_script` dual-shape

### Rationale

`batch_commands` today is a thin wrapper over bash invocations: array of commands, sequential execution, per-command result capture. `exec_script` is a thicker wrapper: single multi-line script, `set -euo pipefail`, single unified output. The CLAUDE.md guidance already says "batch_commands has no sudo support — use exec_command instead" — there's no good reason to have both when a single tool can express either shape.

The dual-shape signature keeps today's affordances:
- **Script mode** (existing behavior) for free-form multi-line scripts with pipefail.
- **Commands mode** (absorbed from `batch_commands`) for discrete command sequences where the model wants per-command visibility (e.g., "show me stdout of each step").

### Updated tool definition

```jsonc
{
  "name": "exec_script",
  "description": "Run bash in one of two modes. Script mode: pass a multi-line string via script; runs under set -euo pipefail with unified stdout/stderr. Commands mode: pass an array via commands; each runs sequentially with per-command output. Provide exactly one of script or commands.",
  "parameters": {
    "type": "object",
    "properties": {
      "script":         { "type": "string", "description": "Multi-line bash script (script mode)" },
      "commands":       { "type": "array", "items": { "type": "string" }, "description": "Sequential commands (commands mode)" },
      "stop_on_error":  { "type": "boolean", "description": "Commands mode only. Default true. Ignored for script mode (pipefail covers it)." },
      "timeout_ms":     { "type": "integer", "description": "Default 120000, max 600000" },
      "cwd":            { "type": "string", "description": "Working directory; defaults to current cwd" }
    }
  },
  "riskTier": "execute"
}
```

Parameter validation in the handler:

- Exactly one of `script` / `commands` must be provided. Both or neither → validation error.
- `commands` array must be non-empty.
- Other params validated as today.

### Output shape

**Script mode** (unchanged): a single string containing stdout + stderr + exit-code summary, matching today's `exec_script` output.

**Commands mode** (matches today's `batch_commands`):

```ts
interface CommandResult {
  command: string;
  status: "ok" | "error";
  exit_code: number;
  stdout: string;
  stderr: string;
}

interface CommandsModeResult {
  results: CommandResult[];
  stopped_at?: number;  // index where execution halted (set_on_error triggered)
}
```

Serialized to JSON in the tool result.

### Risk tier logic

`commandRisk.ts.getRiskTier("exec_script", args)` is extended:

```ts
if (toolName === "exec_script") {
  if (Array.isArray(args?.commands)) {
    // Inherit batch_commands tier logic
    const cmds = (args.commands as unknown[]).map(String);
    if (cmds.some(c => DESTRUCTIVE_PATTERNS.some(p => p.test(c)))) return "destructive";
    if (cmds.every(c => SAFE_COMMAND_PATTERNS.some(p => p.test(c)))) return "read";
    return "execute";
  }
  // Script mode — keep today's behavior
  return "execute";
}
```

The existing `batch_commands` entry in `RISK_TIERS` is removed. The explicit branch above replaces it.

### Implementation outline

- `execScript.ts` gets a top-level dispatch: if `args.commands` is an array, run the `batch_commands` body (extracted to a local helper); else run the existing script body.
- Both paths share the `cwd`, `timeout_ms` handling, and approval flow.
- `batchCommands.ts` is deleted; any helpers it owns (safe-command normalization, progress hooks) move into `execScript.ts` if not already shared.

---

## Section 3 — Tests & Migration

### New tests

**`server/src/__tests__/tools/download/siteDetect.test.ts`:**
- YouTube variants: `www.youtube.com`, `youtu.be`, `m.youtube.com`, `music.youtube.com` → `"youtube"`.
- DeviantArt: `www.deviantart.com`, `artist.deviantart.com`, `deviantart.com` → `"deviantart"`.
- Invalid URL → `null`.
- Unknown host (`example.com`) → `null`.

**`server/src/__tests__/tools/download/downloadMedia.test.ts`:**
- Auto-detected YouTube URL routes to youtube dispatcher (stub).
- Auto-detected DeviantArt URL routes to deviantart dispatcher (stub).
- Explicit `site` override wins when URL and override disagree.
- Unknown URL + no override → error message listing supported sites.
- `limit` and `options` pass-through to dispatcher.

**`server/src/__tests__/tools/core/execScript.test.ts`** (new or extended):
- Script mode: existing behavior preserved (spot check that `set -euo pipefail` runs and unified output returns).
- Commands mode: returns `{results: [...]}`, one entry per command.
- Commands mode `stop_on_error: true` halts on first failure, fills `stopped_at`.
- Commands mode `stop_on_error: false` runs all commands.
- Validation error when both `script` and `commands` present.
- Validation error when neither present.
- Validation error when `commands` is an empty array.

**`server/src/__tests__/services/tools/commandRisk.test.ts`** (extend):
- `exec_script` with commands=all-safe → `"read"`.
- `exec_script` with commands containing a destructive pattern → `"destructive"`.
- `exec_script` with commands mixed → `"execute"`.
- `exec_script` with script string → `"execute"` (unchanged).

### Deleted tests

- `server/src/__tests__/tools/core/batchCommands.test.ts` (if present) — delete.
- `server/src/__tests__/tools/download/downloadYoutube.test.ts` (if present) — delete.
- `server/src/__tests__/tools/download/downloadDeviantart.test.ts` (if present) — delete.

### File-level changes

**Created:**
- `server/src/tools/download/downloadMedia.ts`
- `server/src/tools/download/siteDetect.ts`
- `server/src/tools/download/youtubeDispatch.ts` (extraction, not rewrite)
- `server/src/tools/download/deviantartDispatch.ts` (extraction, not rewrite)
- test files above

**Modified:**
- `server/src/tools/core/execScript.ts` — add commands-mode branch + validation
- `server/src/tools/index.ts` — remove 3 imports, add 1
- `server/data/tool-definitions.json` — remove 3 entries, add `download_media`, update `exec_script` schema
- `server/src/services/tools/commandRisk.ts` — remove `batch_commands`, `download_youtube`, `download_deviantart` entries; add `download_media: "execute"`; extend `getRiskTier` for `exec_script` commands-mode branch
- `server/src/services/tools/toolRouter.ts` — update download-group keywords (drop youtube/deviantart-specific triggers if present; add `download_media`); drop `batch_commands` from core/always-on if listed there
- `server/src/services/systemPrompt.ts` — update any mentions of old tool names
- `src/utils/toolGroups.ts` — swap display names in download group; drop `batch_commands` from CORE_TOOLS
- `src/components/knowledge-map/knowledgeMapData.ts` — swap nodes
- `CLAUDE.md` — tool tables, tool safety guardrails section
- `CHANGELOG.md` — append B5 entry

**Deleted:**
- `server/src/tools/download/downloadYoutube.ts`
- `server/src/tools/download/downloadDeviantart.ts`
- `server/src/tools/core/batchCommands.ts`
- obsolete test files listed above

### Rollout

- Single atomic change. No feature flag, no deprecation window.
- In-flight conversation risk: any prompt that still references `download_youtube` / `download_deviantart` / `batch_commands` by name returns `tool not found`; model self-corrects.
- No data migration. No persisted state references the old names.

### Acceptance criteria

1. `grep -rn "download_youtube\|download_deviantart\|batch_commands" server/ src/ CLAUDE.md README.md 2>/dev/null` returns only the `CHANGELOG.md` entry and historical `docs/superpowers/specs/` + `server/dumps/` references.
2. `download_media("https://www.youtube.com/watch?v=XXX")` (no explicit site) routes to the youtube dispatcher.
3. `download_media("https://proxy.example/yt-watch?v=XXX", { site: "youtube" })` (unknown host) routes to the youtube dispatcher via override.
4. `download_media("https://example.com/foo")` returns the unsupported-site error.
5. `exec_script({ script: "echo hi" })` behaves identically to today: one string, pipefail active.
6. `exec_script({ commands: ["echo a", "false", "echo c"] })` with `stop_on_error` default returns `{results: [{command: "echo a", status: "ok", ...}, {command: "false", status: "error", exit_code: 1, ...}], stopped_at: 1}`.
7. `exec_script({ commands: ["echo a", "false", "echo c"], stop_on_error: false })` returns all three results.
8. `exec_script({})` or `exec_script({ script: "x", commands: ["y"] })` returns a validation error naming the constraint.
9. `commandRisk.getRiskTier("exec_script", { commands: ["ls", "pwd"] })` returns `"read"`.
10. `commandRisk.getRiskTier("exec_script", { commands: ["rm -rf /"] })` returns `"destructive"`.
11. `bun run typecheck` passes in `server/` and `src/`.
12. `cd server && bun test` passes, with no new failures beyond the documented baseline.

---

## Open questions

Resolved during brainstorming:

- **Tool naming:** `download_media` (not `download_file_enhanced` or similar). One-of `site` enum, auto-detected with override.
- **Dual-shape exec_script:** two mutually-exclusive parameters rather than polymorphic `commands: string | string[]`, to preserve each mode's natural output shape.
- **Migration:** hard rename + CHANGELOG; no deprecation stubs.
- **Site-specific options:** exposed via `options: Record<string, unknown>` pass-through, not a typed union per site. Pragmatic; avoids schema churn when adding new options to underlying CLI tools.

Deferred:

- Adding more sites (e.g., Twitch, Reddit) — out of scope until a user asks.
- Per-command `cwd` in commands-mode `exec_script` — today's `batch_commands` doesn't support it; not adding in B5.

## Next step

After user review of this spec, invoke `writing-plans` to produce an implementation plan.
