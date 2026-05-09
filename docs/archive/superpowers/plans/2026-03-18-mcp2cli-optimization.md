# mcp2cli Optimization Roadmap

**Date:** 2026-03-18
**Status:** In Progress
**Goal:** Reduce token overhead and context bloat from CLI-as-Tool-Layer, upgrade to latest mcp2cli

## Background

Audit of the CLI-as-Tool-Layer found:
- mcp2cli is 6 versions behind (1.7.0 vs 2.3.0 upstream)
- CLI context (541 tokens) is always injected, even for non-API requests
- CLI discovery commands (`ocli commands`, `--help`) get the wrong truncation limit (6K vs 16K)
- System prompt doesn't teach the LLM about new `--jq`/`--head` flags for output filtering
- No telemetry tracking for CLI context overhead

The CLI-as-Tool-Layer architecture is sound (15% fewer tokens than native MCP, zero tool slots), but these optimizations will further reduce waste.

## Tasks

### 1. Upgrade mcp2cli (1.7.0 -> 2.3.0)

**Command:** `pipx upgrade mcp2cli`

Key new features:
- `--jq EXPR` — inline JSON filtering (reduces token-heavy raw output)
- `--head N` — truncate to first N array elements
- `--search PATTERN` — case-insensitive tool name filtering
- Bake mode (`@name`) — saved connection presets
- TOON encoding — token-efficient output format

No breaking changes. Drop-in upgrade.

### 2. Keyword-gate CLI context injection

**Files:** `cliToolLayer.ts`, `orchestrationPrep.ts`, `chatOrchestrator.ts`

Add `shouldInjectCliContext(message)` that checks for API-related keywords:
```
/\b(api|ocli|mcp2cli|gitea|swagger|openapi|rest\s*api|endpoint|profile|bearer)\b/i
```

Only call `getCliToolContext()` when this returns true. Saves ~541 tokens on ~80% of requests where the user isn't doing API work.

**Before:** `const cliToolContext = getCliToolContext();`
**After:** `const cliToolContext = shouldInjectCliContext(message) ? getCliToolContext() : "";`

Apply in both:
- `orchestrationPrep.ts:352` (primary path)
- `chatOrchestrator.ts:356` (remote-to-local fallback)

### 3. CLI discovery commands get higher truncation limit

**File:** `chatOrchestrator.ts`

CLI discovery goes through `exec_command`, so `DISCOVERY_TOOLS.has("exec_command")` is always false. Add command-argument inspection:

```typescript
function isCliDiscoveryCommand(command?: string): boolean {
  if (!command) return false;
  return /^\s*ocli\s+commands(\s|$)/.test(command) ||
         /^\s*ocli\s+\w+\s+--help/.test(command) ||
         /^\s*mcp2cli\s+.*--list/.test(command) ||
         /^\s*mcp2cli\s+.*--help/.test(command);
}
```

Use 16K char limit for these instead of 6K.

### 4. Update system prompt with --jq and --head flags

**File:** `cliToolLayer.ts` (`getCliToolContext()`)

Update the "How to use ocli" and "Rules" sections:
- Add `--jq` example: `ocli repos_search --q test --jq '[.data[].full_name]'`
- Add `--head` example: `ocli repos_search --q test --head 5`
- Replace shell pipe jq guidance with native `--jq` flag
- Add mcp2cli `--jq` and `--head` examples

This is more reliable than shell piping (works on Windows too) and the LLM doesn't need to remember jq syntax separately.

### 5. Add cliToolContextLength to telemetry

**Files:** `telemetryCollector.ts`, `orchestrationPrep.ts`

Add `cliToolContextLength: number` to `RequestTelemetry` and `startRequest()` init.
Record `cliToolContext.length` in orchestrationPrep before building the system prompt.

Enables empirical monitoring via `/dump` — can track how often CLI context is injected and its size over time.

## Expected Impact

| Metric | Before | After |
|--------|--------|-------|
| CLI context on non-API requests | 541 tokens | 0 tokens |
| CLI discovery truncation | 6,000 chars | 16,000 chars |
| mcp2cli output filtering | Shell pipe (fragile) | Native --jq/--head |
| CLI overhead visibility | None | Telemetry field |
| mcp2cli version | 1.7.0 | 2.3.0 |

## Files Modified

- `server/src/services/cliToolLayer.ts` — keyword gate + prompt updates
- `server/src/services/orchestrationPrep.ts` — conditional injection + telemetry
- `server/src/services/chatOrchestrator.ts` — conditional injection + discovery limit
- `server/src/services/telemetryCollector.ts` — new field
