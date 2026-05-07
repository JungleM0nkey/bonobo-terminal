# Server-Side Context Routing & Task Patterns

**Date**: 2026-03-30
**Status**: Design
**Inspired by**: MEX (launchx.page/mex) — structured scaffold + drift detection for AI agents
**Reviewed by**: Expert panel (Wiegers, Fowler, Nygard, Adzic) — see Appendix A

---

## Problem Statement

The 9B local model wastes tokens on irrelevant context and fails complex multi-tool workflows due to lack of task-specific guidance.

**Token waste**: The system prompt injects SSH context, terminal context, and repomap on every request regardless of relevance. A simple "what's the weather?" query gets ~4,300 tokens of system prompt; a targeted query needs ~1,800.

**Workflow failures**: Multi-step tool chains (video generation, SSH deployment, browser interaction) fail because the model doesn't know the correct tool sequence, required parameters, or common pitfalls. Evidence: 6 consecutive video generation failures across dumps d328df27, 0fe8cd2d, faf59409, b225171c, 9b5e02aa, eb9bc456 — the model called `run_code` with Python subprocess, hallucinated `execute_video_generation`, passed URLs as image paths, and retried failed approaches in loops.

---

## Design Overview

Two complementary features:

1. **Context Gating** — Conditionally inject system prompt sections based on message keywords (conservative: gate SSH and terminal context only)
2. **Task Pattern Injection** — Load task-specific step-by-step guides when tool groups are triggered, injected into the system prompt alongside tool definitions

---

## 1. Context Gating

### Current State

| Section | Condition | Tokens | Gate Today? |
|---------|-----------|--------|-------------|
| Base instructions | Always | ~470 | No |
| Tool guidelines | Always | ~234 | No |
| XML tool format | Always (XML mode) | ~207 | No |
| Tool definitions (11 core) | Always | ~900 | No |
| Memory context | Qdrant score > 0.3 | ~50-500 | Already gated |
| Repomap | `isCodeRelated()` | ~1,500 | Already gated |
| CLI tool context | Keyword match | ~541 | Already gated |
| **Terminal context** | **Scrollback exists** | **~500** | **Gate** |
| **SSH context** | **SSH detected in scrollback** | **~200-400** | **Gate** |
| Session state | Non-empty | ~100-200 | No (self-gating) |
| Uploaded image | Image attached | ~21 | Already gated |

### Changes

**Terminal context** (orchestrationPrep.ts:298-309): Add keyword gate. Only inject when the user's message specifically references terminal output they saw.

```typescript
// Targets references to terminal output, not general programming terms.
// "error" alone is too broad; require terminal-specific qualifiers.
const TERMINAL_CONTEXT_PATTERN = /\b(terminal|stderr|stdout|scrollback|that error|the output|exit code|what it printed|what it said|the result|command output)\b|^!|\$ /i;
```

**SSH context** (orchestrationPrep.ts:289-296): Add keyword gate. Only inject when the message references SSH or remote operations.

```typescript
const SSH_CONTEXT_PATTERN = /\b(ssh|remote|server|deploy|melmbox|raidbox|tunnel|scp|sftp)\b/i;
```

**Implementation**: Both gates are checked in `prepareOrchestration()` before extracting scrollback. The scrollback read itself is skipped when neither gate fires, saving the `ptyManager.getScrollback()` call.

**Token savings**: ~500-900 tokens on messages that don't reference terminal/SSH (majority of requests).

---

## 2. Task Pattern System

### Architecture

```
User message arrives
    |
    v
toolRouter.selectToolsWithMeta(message)
    |-- matches TOOL_TRIGGERS (existing)
    |-- returns firedTriggers labels
    v
orchestrationPrep.prepareOrchestration()
    |-- calls getMatchedPatterns(message, firedTriggers)
    |-- patterns matched by trigger labels OR by pattern-local keywords
    |-- accumulated up to MAX_PATTERN_TOKENS cap
    v
systemPrompt.buildSystemPrompt()
    |-- injects pattern text as "## Task Guide" section
    |-- placed AFTER tool definitions, BEFORE memory context
    v
LLM receives focused step-by-step guidance for the detected task
```

### Storage

Follow the `presetOverrides.ts` pattern:

- **Data**: `server/data/task-patterns.json` — array of pattern objects
- **Module**: `server/src/config/taskPatterns.ts` — TypeScript interface, lazy load, in-memory cache
- **No TTL needed** — patterns change infrequently; cache invalidated on write

### Error Handling

If `task-patterns.json` is missing or malformed, `loadPatterns()` returns an empty array. Pattern injection degrades gracefully — the system prompt is built without the `## Task Guide` section. A warning is logged on first failed load. Normal request flow is never interrupted by pattern failures.

### Interface

```typescript
interface TaskPattern {
  /** Unique identifier. */
  id: string;
  /** Human-readable name shown in telemetry. */
  name: string;
  /** TOOL_TRIGGERS labels that activate this pattern.
   *  When a trigger fires, the pattern is included. */
  triggers: string[];
  /** Optional keyword regex (string form) for patterns that don't map to a
   *  TOOL_TRIGGERS label. Checked against the user message independently.
   *  This allows patterns for always-on tools (e.g., run_code) that have
   *  no trigger entry. */
  keywords?: string;
  /** Markdown text injected into the system prompt when triggered.
   *  Should be concise (200-400 tokens). Contains steps, warnings, examples. */
  prompt: string;
  /** Whether this pattern is active. Allows disabling without deleting. */
  enabled: boolean;
}
```

### Size Limit

```typescript
/** Hard cap on total pattern tokens injected per request.
 *  Prevents accidental context overflow when multiple patterns fire. */
const MAX_PATTERN_TOKENS = 600; // ~2,100 chars
```

`getMatchedPatterns()` accumulates matched patterns in priority order (HIGH patterns first) until the token estimate reaches the cap, then stops. With 6 defined patterns at 200-400 tokens each, typically only 1-2 patterns fire per request (tool triggers are fairly distinct).

### Integration Points

**toolRouter.ts** — `selectToolsWithMeta()` already returns `firedTriggers: string[]` (exposed in telemetry as `toolTriggersFired`). No change needed — the existing field is sufficient.

**taskPatterns.ts** — `getMatchedPatterns(message: string, firedTriggers: string[]): string[]` resolves patterns by:
1. Matching `pattern.triggers` against `firedTriggers` (trigger-based)
2. Matching `pattern.keywords` regex against `message` (keyword-based, for patterns like sandbox-code that have no trigger)
3. Accumulating prompt text up to `MAX_PATTERN_TOKENS`
4. Returning an array of prompt strings

**orchestrationPrep.ts** — After tool selection, calls `getMatchedPatterns(message, toolSelectionMeta.firedTriggers)` and passes the result to `buildSystemPrompt()` as a new `taskPatterns` option.

**systemPrompt.ts** — New section in `buildSystemPrompt()`:
```typescript
if (opts.taskPatterns?.length) {
  parts.push(`\n## Task Guide\n\n${opts.taskPatterns.join("\n\n---\n\n")}`);
}
```

Placed after tool definitions (the model needs to know what tools exist before reading the guide) and before memory context (memory is supplemental; the guide is primary).

**telemetry** — `requestTelemetry.patternsInjected: string[]` records which pattern IDs were injected, visible in debug dumps. Additionally, track `roundsToFirstToolCall: number` per request to measure whether patterns reduce the number of wasted rounds.

### Priority Patterns

Based on failure analysis across 6 debug dumps and tool complexity assessment:

#### HIGH Priority

**1. `video-generation`** (triggers: `["video"]`)
```markdown
## Video Generation Guide

1. **Image source**: If user attached an image, use `image_path="attached"`. If they gave a URL, download it first with `download_file`, then use the local path. Never pass a URL directly to `generate_video`.
2. **Call `generate_video`** with:
   - `image_path`: absolute local path or "attached"
   - `prompt`: describe the desired MOTION/ACTION, not the static scene
   - `resolution`: match image orientation — portrait image = "hd-portrait", landscape = "hd"
   - `duration`: "short" (3s), "medium" (5s), "long" (8s)
3. **Wait**: Generation takes 1-3 minutes. The tool reports progress automatically.
4. **Result**: The tool returns the output file path. Share it with the user.

WARNING: Do NOT use run_code or exec_command to generate video. Only use the generate_video tool.
WARNING: Do NOT retry with different tool names if generate_video fails. Report the error to the user.
```

**Test fixture**:
- Input: "generate a video from this image" + attached image
- Expected first tool call: `generate_video(image_path="attached", prompt=..., resolution="hd", duration="medium")`
- NOT expected: `run_code(...)`, `exec_command(...)`, `execute_video_generation(...)`

**2. `ssh-operations`** (triggers: `["ssh"]`)
```markdown
## SSH Operations Guide

1. **Check existing connections**: Call `ssh_list_connections` first to avoid duplicates.
2. **Connect**: Call `ssh_connect` with host, username, and auth method. Extract the `connection_id` from the result — you MUST use this exact ID for all subsequent calls.
3. **Run commands**: Call `ssh_run` with the `connection_id` from step 2. Each command runs independently (no shell state between calls).
4. **File operations**: Use `ssh_read_file` / `ssh_write_file` with the `connection_id`.
5. **Disconnect**: Call `ssh_disconnect` when done.

WARNING: Never run interactive commands (top, tail -f, watch, vim) — they will timeout at 30s.
WARNING: The connection_id must be extracted from ssh_connect output. Never fabricate one.
```

**Test fixture**:
- Input: "SSH into melmbox and check disk space"
- Expected first tool call: `ssh_list_connections()`
- Expected second tool call: `ssh_connect(host="melmbox", ...)`

**3. `browser-interaction`** (triggers: `["browser"]`)
```markdown
## Browser Interaction Guide

Protocol: navigate -> snapshot -> identify refs -> interact -> snapshot to verify.

1. **Open**: `browse_web` with `commands: ["open https://example.com"]`
2. **Snapshot**: `commands: ["snapshot"]` — returns element refs like @e1, @e2, etc.
3. **Interact**: Use refs from the LATEST snapshot only:
   - Click: `["click @e3"]`
   - Fill: `["fill @e5 search text here"]`
   - Get text: `["get text @e2"]`
   - Scroll: `["scroll down"]`
4. **After navigation**: Always re-snapshot. Old refs are invalid after page changes.

The `commands` parameter is an ARRAY of strings, not a single string.
WARNING: Never use CSS selectors or XPath. Only use @eN refs from snapshot output.
```

**Test fixture**:
- Input: "go to example.com and fill in the search form"
- Expected first tool call: `browse_web(commands: ["open https://example.com", "snapshot"])`

#### MEDIUM Priority

**4. `web-research`** (triggers: `["research"]` only — NOT `"web"`, since plain URL scraping doesn't need a research workflow)
```markdown
## Web Research Guide

1. Check `search_web_index` first — the page may already be indexed from a previous session.
2. Use `internet_search` with a focused query to find relevant URLs.
3. Use `web_scrape` on the 2-3 most relevant URLs (NOT on search queries — it needs a URL).
4. Synthesize findings into <500 words unless the user asked for more detail.

WARNING: `web_scrape` and `query_url` require a URL, not a search query.
WARNING: Never use exec_command with curl for HTML pages — use web_scrape instead.
```

**5. `download-workflows`** (triggers: `["download", "youtube", "deviantart"]`)
```markdown
## Download Guide

- **YouTube URL** (youtube.com, youtu.be): Use `download_youtube`. Set `playlist: false` explicitly if the URL has a `list=` parameter and you only want one video.
- **DeviantArt URL**: Use `download_deviantart`. Always set `limit` (default: 50).
- **Any other URL**: Use `download_file`.
- Never use exec_command with wget or curl — download_file has resume and progress tracking.
```

**6. `sandbox-code`** (triggers: `[]`, keywords: `"\\b(run code|execute code|python script|data processing|transform data|calculate|parse file|convert|csv|json.*process|file.*transform)\\b"`)

Note: This pattern uses the `keywords` field instead of `triggers` because `run_code` is an always-on tool with no `TOOL_TRIGGERS` entry. The keyword regex only fires on explicit code execution requests, not on every message.

```markdown
## Sandboxed Code Execution Guide

- Read files from `/input/<filename>` — list needed host paths in the `inputs` array.
- Write output to `/output/<filename>` — files are copied to the working directory after execution.
- Default timeout: 60s. Set `timeout_s` up to 300 for long tasks.
- Prefer over chaining 3+ exec_command calls.
```

---

## 3. Drift Detection (Future Phase)

Not in initial implementation scope. Outline for later:

- `bun run check-drift` CLI command
- Validates: tool names in task patterns match registered tools, file paths in system prompt exist, keyword patterns in TOOL_TRIGGERS have at least one matching tool
- Scoring: 100 baseline, -10/error, -3/warning
- Could run as a pre-commit hook via `mex watch`-style integration

---

## Implementation Sequence

### Phase 1: Task Patterns (highest impact)
1. Create `server/src/config/taskPatterns.ts` — interface, load/cache, getMatchedPatterns() with MAX_PATTERN_TOKENS cap, graceful degradation on missing/corrupt JSON
2. Create `server/data/task-patterns.json` — initial 6 patterns (3 HIGH, 3 MEDIUM)
3. Modify `orchestrationPrep.ts` — load patterns by trigger + keywords, pass to systemPrompt
4. Modify `systemPrompt.ts` — inject `## Task Guide` section after tools, before memory
5. Add `patternsInjected` to telemetry in `telemetryCollector.ts`
6. Validate: run test fixtures for HIGH priority patterns (manual or scripted)

### Phase 2: Context Gating (token optimization)
1. Add `TERMINAL_CONTEXT_PATTERN` and `SSH_CONTEXT_PATTERN` to orchestrationPrep
2. Gate scrollback extraction behind keyword match
3. Verify no regression on SSH/terminal-referencing messages

### Phase 3: Drift Detection (maintenance)
1. Script in `server/scripts/check-drift.ts`
2. Validates patterns, tools, file references
3. Optional pre-commit hook

---

## Success Criteria

| Metric | Target | Measurement |
|--------|--------|-------------|
| Video generation success | First tool call is `generate_video` (not `run_code`/`exec_command`) | Manual test with attached image prompt |
| SSH workflow success | Model extracts `connection_id` from output, never fabricates | Manual test with SSH task |
| Rounds to correct tool | <= 2 rounds for pattern-guided tasks | `roundsToFirstToolCall` in telemetry |
| Token savings (gating) | -500 tokens on non-terminal/SSH messages | Compare system prompt length before/after |
| Pattern size safety | Never exceed 600 tokens of injected patterns | `MAX_PATTERN_TOKENS` enforced in code |
| Graceful degradation | Requests succeed when task-patterns.json is missing | Delete file, verify normal operation |

---

## Token Budget Impact

| Scenario | Before | After | Savings |
|----------|--------|-------|---------|
| Simple question (no code/tools) | ~1,841 | ~1,341 | -500 (terminal ctx removed) |
| Code question (no SSH/terminal) | ~4,291 | ~3,791 | -500 (terminal ctx removed) |
| Video generation request | ~2,141 | ~2,441 (+pattern) | +300 (pattern added, worth it) |
| SSH deployment | ~2,541 | ~2,741 (+pattern) | +200 (pattern added, worth it) |

The patterns ADD ~200-400 tokens per request when triggered, but they are targeted investments that directly prevent multi-round failure loops (which waste 5,000-20,000 tokens on retries).

---

## Files Modified

| File | Change |
|------|--------|
| `server/src/config/taskPatterns.ts` | NEW — interface, load/cache, getMatchedPatterns(), MAX_PATTERN_TOKENS |
| `server/data/task-patterns.json` | NEW — initial 6 pattern definitions |
| `server/src/services/orchestrationPrep.ts` | Add pattern loading + context gating keywords |
| `server/src/services/systemPrompt.ts` | Add taskPatterns injection section + SystemPromptOpts field |
| `server/src/services/telemetryCollector.ts` | Add patternsInjected field |

---

## Design Decisions

| Decision | Rationale | Alternatives Considered |
|----------|-----------|------------------------|
| JSON in `server/data/` | Matches 5 existing data files; enables future UI editing; no restart to update | TypeScript objects (requires restart), Markdown (no structured schema) |
| Trigger-based activation | Reuses existing `TOOL_TRIGGERS` infrastructure; zero new matching code for most patterns | Semantic/embedding match (expensive per-request), always-on (token waste) |
| `keywords` field on TaskPattern | Solves the always-on tool problem (run_code has no trigger) without changing toolRouter | Adding fake TOOL_TRIGGERS entries (confusing), separate pattern router (over-engineered) |
| MAX_PATTERN_TOKENS = 600 | Fits 1-2 patterns comfortably; prevents runaway context; worst case is ~17% of typical prompt budget | No cap (risk of overflow), per-pattern cap (hard to tune) |
| Graceful degradation | Pattern system must never break normal requests; it's an enhancement, not a dependency | Strict validation (blocks requests on bad config) |

---

## Known Limitations (v1)

- **No intent classification**: A user debugging a failed video generation gets the same "how to generate video" pattern as a user starting fresh. v2 should consider trigger context (e.g., is there already a `generate_video` tool result in history?).
- **Static patterns only**: Patterns are authored by developers and stored as JSON. No learning from successful/failed tool sequences. v2 could auto-generate patterns from telemetry.
- **No UI for editing**: Patterns are edited directly in `task-patterns.json`. A settings panel could be added later following the `InferenceTuning` component pattern.

---

## Appendix A: Expert Panel Review Summary

**Reviewers**: Karl Wiegers (requirements), Martin Fowler (architecture), Michael Nygard (reliability), Gojko Adzic (testability)

| # | Severity | Finding | Resolution |
|---|----------|---------|------------|
| 1 | Critical | No error handling for missing/corrupt patterns.json | Added: graceful degradation spec, empty-array fallback |
| 2 | Critical | No measurable success criteria | Added: Success Criteria table with 6 metrics |
| 3 | Major | sandbox-code pattern has no TOOL_TRIGGERS label | Added: `keywords` field on TaskPattern for trigger-independent activation |
| 4 | Major | No pattern size limit | Added: `MAX_PATTERN_TOKENS = 600` cap |
| 5 | Major | No test strategy for pattern content | Added: test fixtures for each HIGH priority pattern |
| 6 | Major | Trigger-to-intent coupling is rigid | Acknowledged in Known Limitations as v2 concern |
| 7 | Minor | TERMINAL_CONTEXT_PATTERN too broad ("error", "output") | Tightened: requires terminal-specific qualifiers, not general programming terms |
| 8 | Minor | web-research pattern fires on `web` trigger (too broad) | Fixed: only fires on `research` trigger |
