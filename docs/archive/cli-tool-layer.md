# SPEC: CLI-as-Tool-Layer Integration

**Date:** 2026-03-13
**Status:** Complete (Phases 1-3 implemented)
**Scope:** Full CLI-as-tool-layer — ocli core, mcp2cli integration, agent-driven improvements

## Problem

Bonobo Terminal's LLM agent has a 16-tool cap to keep small models focused. Adding access to external REST APIs (Gitea, GitHub, Home Assistant) or scaling MCP server access beyond 3 servers would require writing custom tools for each endpoint — unsustainable and cap-busting.

## Solution

Integrate **openapi-to-cli** (`ocli`) and **mcp2cli** as a CLI-based meta-tool layer. The agent discovers and executes API calls through `exec_command` — no new tools needed. A thin service layer (`cliToolLayer.ts`) manages installation, profiles, and injects guidance into the system prompt.

**Core principle:** One shell tool to rule them all. The agent discovers commands on demand via BM25 search, keeping the context window free for reasoning instead of tool schemas.

## Research Backing

Independent benchmarks validate the CLI-as-tool-layer pattern:

| Source | Finding |
|--------|---------|
| ScaleKit (Claude Sonnet 4, GitHub) | CLI is 7-32x cheaper than MCP, 100% vs 72% reliability |
| mcp2cli token analysis | 96-99% token savings vs native MCP schema injection |
| Speakeasy Dynamic Toolsets | 91-97% token reduction with discover→describe→execute pattern |

References:
- [openapi-to-cli](https://github.com/EvilFreelancer/openapi-to-cli) — TypeScript, MIT
- [mcp2cli](https://github.com/knowsuchagency/mcp2cli) — Python, MIT

## Architecture

```
┌─────────────────────────────────────────────────┐
│                  Frontend (React)                │
│  ┌──────────┐  ┌───────────┐  ┌──────────────┐ │
│  │ ChatInput│  │/api-add   │  │ Settings     │ │
│  │          │  │slash cmd  │  │ (future: UI) │ │
│  └────┬─────┘  └─────┬─────┘  └──────────────┘ │
└───────┼───────────────┼─────────────────────────┘
        │               │
        ▼               ▼
┌─────────────────────────────────────────────────┐
│                  Backend (Hono)                   │
│                                                   │
│  systemPrompt.ts ── injects CLI layer guidance   │
│                     when profiles/sources exist   │
│                                                   │
│  commandRisk.ts ─── safe patterns for discovery  │
│                     (ocli commands, mcp2cli       │
│                      --list, --help)              │
│                                                   │
│  cliToolLayer.ts ── profile CRUD, install check, │
│                     prompt context builder,       │
│                     slash command backend          │
│                                                   │
│  exec_command ───── actual ocli/mcp2cli calls    │
│                     (unchanged existing tool)      │
└─────────────────────────────────────────────────┘
        │
        ▼
┌───────────────────┐  ┌────────────────────┐
│  ocli (npm)       │  │  mcp2cli (pip)     │
│  ~/.ocli/         │  │  ~/.cache/mcp2cli/ │
│  profiles.ini     │  │                    │
│  specs/           │  │                    │
└───────────────────┘  └────────────────────┘
```

## Components

### 1. `server/src/services/cliToolLayer.ts`

New service managing the CLI tool layer lifecycle.

**Install detection:**
- On `init()`, run `which ocli` and `which mcp2cli`
- Store availability as boolean flags
- Log warnings if missing with install instructions
- `init()` is fire-and-forget: caller uses `.catch(err => console.warn(...))` to match existing startup patterns (llamaManager, mcpClient)
- If `init()` fails or never completes, `getCliToolContext()` returns empty string (safe degradation)

**Profile CRUD (ocli):**
- `listProfiles(): Promise<OcliProfile[]>` — parse `ocli profiles list` output
- `addProfile(name, opts): Promise<void>` — run `ocli profiles add`
- `removeProfile(name): Promise<void>` — run `ocli profiles remove`
- `getActiveProfile(): Promise<string | null>` — read `.ocli/current` (based on ocli v0.1.7 behavior; verify path against source if upgrading)
- `refreshProfiles(): Promise<void>` — rebuild cached profile list

**mcp2cli source registry:**
- Config stored at `server/data/mcp2cli-sources.json`
- Schema:
  ```typescript
  interface Mcp2cliSource {
    name: string;
    type: "mcp";
    url: string;
    transport: "auto" | "sse" | "streamable";
  }
  ```
- `listSources(): Mcp2cliSource[]`
- `addSource(source): void`
- `removeSource(name): void`

**Prompt context builder:**
- `getCliToolContext(): string` — returns the system prompt section
- Returns empty string when no profiles/sources are configured
- Dynamically lists available profiles and sources
- Includes discover→execute pattern with concrete `exec_command()` examples

**Status:**
- `status(): CliToolLayerStatus` — returns install state, profiles, sources

### 2. `systemPrompt.ts` changes

Add `cliToolContext` to `SystemPromptOpts`:

```typescript
interface SystemPromptOpts {
  // ... existing fields ...
  /** CLI tool layer context (ocli profiles, mcp2cli sources). */
  cliToolContext?: string;
}
```

In `buildSystemPrompt()`, inject after memory context (after the `memoryContext` block, before `repomap`):

```typescript
if (opts.cliToolContext) {
  parts.push(opts.cliToolContext);
}
```

**Token budget impact:** The CLI layer adds ~250-350 tokens when active. The base system prompt is ~1,865 tokens (measured in benchmarks). With CLI context, total is ~2,200 tokens — well within the smallest supported context (8,192 tokens minus tool overhead). The `computePromptBudget()` function in `chatOrchestrator.ts` already accounts for system prompt length dynamically, so no budget adjustments are needed.

**Prompt template** (generated by `getCliToolContext()`):

```
## API & MCP Tool Access (CLI Layer)

You can call external APIs and MCP servers through exec_command using ocli and mcp2cli.
This is more token-efficient than loading tool schemas — discover commands on demand.

### Available API Profiles (ocli)
- **gitea** (read-write) — https://gitea.example.com/api/v1

### How to use

**Discover commands:**
exec_command(command="ocli commands --query 'create repository' --limit 5")

**Get help on a specific command:**
exec_command(command="ocli repos_create --help")

**Execute:**
exec_command(command="ocli repos_create --name my-repo --description 'New project'")

**Switch profiles:**
exec_command(command="ocli use gitea")

### Rules
- Always discover before executing — do not guess command names.
- Use --limit 5 to keep discovery results concise.
- For read-only lookups, prefer the read-only profile if available.
- If a command fails, try --help on that command to check parameter names.
```

Estimated overhead: ~250-350 tokens when active, zero when no profiles configured.

### 3. `commandRisk.ts` changes

Add to `SAFE_COMMAND_PATTERNS`:

```typescript
// ocli discovery (read-only)
/^\s*ocli\s+commands(\s|$)/,                      // ocli commands --query "..."
/^\s*ocli\s+profiles\s+list\s*$/,                  // ocli profiles list
/^\s*ocli\s+profiles\s+show(\s|$)/,                // ocli profiles show <name>
/^\s*ocli\s+use\s+[a-zA-Z0-9_-]+\s*$/,              // ocli use <profile> — restricted to safe chars
/^\s*ocli\s+--version\s*$/,                         // ocli --version
/^\s*ocli\s+\S+\s+--help\s*$/,                     // ocli <command> --help
```

Note: mcp2cli safe patterns are deferred to Phase 2 for consistency with the phasing plan. They will be:
```typescript
// mcp2cli discovery (Phase 2)
/^\s*mcp2cli\s+--mcp\s+\S+\s+--list\s*$/,          // mcp2cli --mcp <url> --list
/^\s*mcp2cli\s+--mcp\s+\S+\s+\S+\s+--help\s*$/,    // mcp2cli --mcp <url> <cmd> --help
/^\s*mcp2cli\s+--version\s*$/,                       // mcp2cli --version
```

**What requires approval:**
- Any `ocli <subcommand>` that executes an API call → "execute" tier
- Any `mcp2cli <tool-name> --args` execution → "execute" tier
- `ocli profiles add/remove` → "execute" tier (modifying config)

**Design note:** `ocli use <profile>` is auto-approved because it only changes a local config pointer (`.ocli/current`), not data. `ocli profiles add/remove` require approval because they modify auth credentials.

### 4. `/api-add` slash command

Add to `src/services/slashCommands.ts`:

```typescript
{ command: "/api-add", description: "Add an API profile for ocli" }
```

The slash command sends a structured prompt to the LLM that triggers a conversational onboarding flow. The agent asks the user for:
1. Profile name
2. API base URL
3. OpenAPI spec URL
4. Auth type (bearer/basic) and credentials

Then runs `ocli profiles add` via `exec_command` and calls `cliToolLayer.refreshProfiles()`.

### 5. Status endpoint

Add to `server/src/routes/system.ts`:

```typescript
GET /api/system/cli-tools
→ {
    ocli: { installed: boolean, profiles: OcliProfile[] },
    mcp2cli: { installed: boolean, sources: Mcp2cliSource[] }
  }

POST /api/system/cli-tools/refresh
→ { ok: true }
```

### 6. Startup integration

In `server/src/index.ts`, call `cliToolLayer.init()` during server boot (fire-and-forget, matching existing patterns):

```typescript
cliToolLayer.init().catch((err) => console.warn("CLI tool layer init failed:", err));
```

**chatOrchestrator.ts integration (two injection points):**

Both the main `prepareOrchestration()` path and the remote→local fallback path in `orchestrateChat()` must include `cliToolContext`.

In `prepareOrchestration()` (alongside the existing `memoryContext` injection, around line 838):

```typescript
const cliToolContext = cliToolLayer.getCliToolContext();
const systemPrompt = buildSystemPrompt({
  // ... existing opts ...
  cliToolContext,
});
```

In the fallback path in `orchestrateChat()` (where the system prompt is rebuilt for local model after remote failure):

```typescript
// Rebuild prompt for local fallback — include CLI context
const cliToolContext = cliToolLayer.getCliToolContext();
const fallbackPrompt = buildSystemPrompt({
  // ... existing opts ...
  cliToolContext,
});
```

### 7. `/api-add` slash command implementation

The `/api-add` entry goes in `src/services/slashCommands.ts` in the `SLASH_COMMANDS` array. In `executeSlashCommand()`, it returns a `systemMessage` that gets sent to the LLM as a conversational prompt (same pattern as other LLM-handled slash commands):

```typescript
case "/api-add":
  return {
    systemMessage: `The user wants to add a new API profile via ocli. Guide them through:\n` +
      `1. Profile name (e.g. "gitea", "github")\n` +
      `2. API base URL\n` +
      `3. OpenAPI spec URL or path\n` +
      `4. Auth: bearer token or basic auth + credentials\n` +
      `Then run: ocli profiles add <name> --api-base-url <url> --openapi-spec <spec> --api-bearer-token <token>`
  };
```

After successful onboarding, the agent should note that the new profile is available. The `cliToolLayer.refreshProfiles()` is called via the `/api/system/cli-tools/refresh` endpoint (the frontend or a subsequent request triggers the refresh).

### 8. Credential handling

Auth tokens passed via `/api-add` flow will appear in:
- Shell command arguments (visible in terminal scrollback)
- Tool call arguments (visible in chat UI)
- Conversation history (IndexedDB)

This is an **accepted risk** for a local, single-user tool. Mitigations:
- ocli stores credentials in `~/.ocli/profiles.ini` (file-system-level access control)
- The terminal panel already shows all `exec_command` output — users expect shell visibility
- Future improvement: have ocli read tokens from environment variables or stdin instead of CLI args

## Onboarding Methods

Three paths to add API profiles, all supported:

1. **Manual** — User runs `ocli profiles add` in the terminal panel. Call `POST /api/system/cli-tools/refresh` or restart server to pick up.
2. **Slash command** — `/api-add` triggers agent-guided conversational onboarding.
3. **Agent-driven** — Agent recognizes user intent ("connect to Gitea API") and runs `ocli profiles add` via `exec_command` autonomously.

## Testing

**Unit tests** (`cliToolLayer.test.ts`):
- `listProfiles()` parses mock ocli output correctly
- `getCliToolContext()` returns empty string when no profiles/sources
- `getCliToolContext()` includes profile names when profiles exist
- `addProfile()` constructs correct ocli command
- Install detection handles missing binary gracefully

**Command risk tests** (extend existing):
- `ocli commands --query "test"` → read (auto-approved)
- `ocli profiles list` → read
- `ocli repos_create --name foo` → execute (needs approval)
- `mcp2cli --mcp http://x --list` → read
- `mcp2cli --mcp http://x search --query test` → execute

**System prompt tests** (extend `systemPrompt.test.ts` — existing prompt unit tests live here, not `chat.test.ts`):
- Prompt includes CLI layer section when `cliToolContext` is provided
- Prompt omits CLI layer section when `cliToolContext` is undefined/empty

**Integration test** (manual, Gitea):
- Onboard Gitea via `/api-add`
- Agent discovers: `ocli commands --query "list repos"`
- Agent executes: `ocli repos_search --q "test"`
- Verify approval fires for writes, auto-approve for discovery

## Phasing

### Phase 1 — ocli core (this spec)
- `cliToolLayer.ts` service
- `commandRisk.ts` safe patterns
- `systemPrompt.ts` conditional injection
- `/api-add` slash command
- Startup health check + status endpoint
- Tests
- Gitea onboarded as first profile

### Phase 2 — mcp2cli integration (follow-up spec)
- `mcp2cli-sources.json` config management
- mcp2cli safe patterns
- System prompt section for mcp2cli sources
- `/mcp-add` slash command
- Benchmark: mcp2cli vs current MCP injection path
- Decision point: graduated migration

### Phase 3 — Agent-driven improvements (follow-up)
- Auto-discover OpenAPI spec URLs
- Suggest profiles from network topology (`get_system_info`)
- Read-only / read-write profile splitting per API

### Out of scope
- OAuth2 support
- Frontend Settings UI for profiles
- Replacing existing MCP tool injection path (Phase 2 decision)

## Dependencies

- `openapi-to-cli` — `npm install -g openapi-to-cli` (v0.1.7+)
- `mcp2cli` — `pip install mcp2cli` (Phase 2)
- No new npm dependencies in the project itself

## Files Changed (Phase 1)

| File | Change |
|------|--------|
| `server/src/services/cliToolLayer.ts` | **New** — core service |
| `server/src/services/commandRisk.ts` | Add safe patterns for ocli discovery (mcp2cli deferred to Phase 2) |
| `server/src/services/systemPrompt.ts` | Add `cliToolContext` opt, inject when present |
| `server/src/services/chatOrchestrator.ts` | Pass `cliToolContext` to `buildSystemPrompt()` |
| `server/src/routes/system.ts` | Add `/api/system/cli-tools` endpoint |
| `server/src/index.ts` | Call `cliToolLayer.init()` at startup |
| `src/services/slashCommands.ts` | Add `/api-add` entry |
| `server/src/services/cliToolLayer.test.ts` | **New** — unit tests |
| `server/src/services/commandRisk.test.ts` | Add ocli safe pattern tests |
| `server/src/services/systemPrompt.test.ts` | Add CLI context prompt injection tests |
