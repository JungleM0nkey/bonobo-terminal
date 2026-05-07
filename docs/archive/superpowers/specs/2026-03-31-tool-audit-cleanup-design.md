# Tool System Audit Cleanup — Design Spec

**Date**: 2026-03-31
**Status**: Ready for implementation
**Scope**: Backend tool definitions, router triggers, system prompt, frontend tool groups, CLAUDE.md

---

## Problem

The built-in tool system has accumulated redundancies and misplacements:

1. `search_web_index` is defined, implemented, and referenced in the system prompt — but never injected into any request. The model can never call it.
2. `search_tool_results` is categorized in `WEB_TOOLS` with no dedicated keyword trigger. It only activates when web-related keywords fire. CLAUDE.md documents a "tool results" trigger that doesn't exist.
3. `discover_tools` is in `WEB_TOOLS` despite being an MCP tool discovery function.
4. The `download` trigger bundles `DOWNLOAD_TOOLS + YOUTUBE_TOOLS + DEVIANTART_TOOLS`, wasting 2 of 16 tool cap slots when the user just wants to download a file.
5. The frontend `toolGroups.ts` has `search_web_index` in the "memory" group and `discover_tools` in the "web" group, mirroring the backend misplacements.
6. The system prompt mentions `search_web_index` in its tool usage guidance — wasted tokens if the tool is unreachable.

---

## Changes

### Backend Changes

#### 1. Move `search_web_index` from `MEMORY_TOOLS` to `WEB_TOOLS` (`core.ts` + `web.ts`)

**Why**: `search_web_index` searches previously scraped web content in Meilisearch. It belongs with web tools, not memory tools.

**File**: `server/src/config/toolDefs/core.ts`
- Remove `search_web_index` from `MEMORY_TOOLS` array (lines 131-142)

**File**: `server/src/config/toolDefs/web.ts`
- Add `search_web_index` to `WEB_TOOLS` array

**Effect**: `search_web_index` now gets injected when web/research keywords fire (same triggers as `web_crawl`, `internet_search`, etc.). This is the natural discovery path — the model scrapes pages, then later searches the local index.

#### 2. Move `discover_tools` from `WEB_TOOLS` to `MCP_TOOLS` (`web.ts` + `system.ts`)

**Why**: `discover_tools` lists MCP server capabilities. It has nothing to do with web scraping.

**File**: `server/src/config/toolDefs/web.ts`
- Remove `discover_tools` from `WEB_TOOLS` array

**File**: `server/src/config/toolDefs/system.ts`
- Add `discover_tools` to `MCP_TOOLS` array

**File**: `server/src/services/toolRouter.ts`
- Update the `discover` trigger (line 102-104) to reference `MCP_TOOLS` instead of filtering `WEB_TOOLS`:
  ```ts
  {
    label: "discover",
    pattern: /find.*tool|discover|what can you|is there a way|available tools|mcp/i,
    tools: MCP_TOOLS,
  },
  ```
  Note: This means `connect_mcp_server` gets injected on discover queries too — acceptable, since discovering tools and connecting servers are closely related actions.

#### 3. Move `search_tool_results` from `WEB_TOOLS` to its own constant + add trigger (`web.ts` + `toolRouter.ts`)

**Why**: Searching past tool results has nothing to do with web tools. It needs its own keyword trigger matching the pattern documented in CLAUDE.md.

**File**: `server/src/config/toolDefs/web.ts`
- Remove `search_tool_results` from `WEB_TOOLS` array
- Create new export: `TOOL_RESULT_TOOLS`

**File**: `server/src/config/toolDefs/index.ts`
- Add `TOOL_RESULT_TOOLS` to barrel export

**File**: `server/src/config/toolDefinitions.ts`
- Add `TOOL_RESULT_TOOLS` to re-export

**File**: `server/src/services/toolRouter.ts`
- Import `TOOL_RESULT_TOOLS`
- Add new trigger:
  ```ts
  {
    label: "tool-results",
    pattern: /previous.*result|earlier.*result|recall.*(?:result|output)|from before|what did.*(?:return|output|show)|past.*(?:result|output)/i,
    tools: TOOL_RESULT_TOOLS,
  },
  ```

#### 4. Trim `download` trigger to just `DOWNLOAD_TOOLS` (`toolRouter.ts`)

**Why**: The `download` keyword is too broad to justify injecting YouTube and DeviantArt tools. Those have dedicated triggers with precise keyword patterns.

**File**: `server/src/services/toolRouter.ts`
- Change line 59 from:
  ```ts
  tools: [...DOWNLOAD_TOOLS, ...YOUTUBE_TOOLS, ...DEVIANTART_TOOLS],
  ```
  To:
  ```ts
  tools: DOWNLOAD_TOOLS,
  ```

**Safety**: YouTube and DeviantArt downloads are still injected by their dedicated triggers. "Download a YouTube video" fires both the `download` trigger (now just `download_file`) AND the `youtube` trigger (`download_youtube`). No functionality lost.

#### 5. Remove system prompt reference to `search_web_index` proactive use (`systemPrompt.ts`)

**Why**: The tool is now keyword-gated (not always-on), so the system prompt shouldn't instruct proactive use. The model will see it when web triggers fire.

**File**: `server/src/services/systemPrompt.ts`
- Line 45: Remove `search_web_index` from the proactive tool guidance line:
  ```
  Before: "search_web_index before scraping. ssh_list_connections before new SSH connections."
  After:  "ssh_list_connections before new SSH connections."
  ```

---

### Frontend Changes

#### 6. Update `toolGroups.ts` to match new backend categories

**File**: `src/utils/toolGroups.ts`

Changes:
- Remove `search_web_index` from the `memory` group
- Add `search_web_index` to the `web` group
- Move `discover_tools` from the `web` group to a new `mcp` group (or rename the `discover`-related tools)
- Add `search_tool_results` to the `results` group (it's already there, just confirming)
- Add `connect_mcp_server` to a new or existing group

Updated `TOOL_GROUPS`:
```ts
memory: {
  label: "memory",
  color: "violet",
  tools: ["save_memory", "search_memory"],
},
web: {
  label: "web",
  color: "cyan",
  tools: ["web_scrape", "query_url", "web_crawl", "internet_search", "search_web_index"],
},
mcp: {
  label: "mcp",
  color: "grape",
  tools: ["discover_tools", "connect_mcp_server"],
},
download: {
  label: "download",
  color: "yellow",
  tools: ["download_file", "download_youtube", "download_deviantart"],
},
// results group unchanged -- already correct
results: {
  label: "results",
  color: "pink",
  tools: ["search_tool_results"],
},
```

Note: Downloads are consolidated into one frontend display group even though they have separate backend triggers. The frontend groups are for display categorization, not injection logic.

---

### Documentation Changes

#### 7. Update CLAUDE.md tool groups table

Update the tool groups table to reflect the new structure:

| Group | Trigger keywords | Tools |
|-------|-----------------|-------|
| Core (always on) | -- | `exec_command`, `read_terminal`, `read_file`, `write_file`, `get_working_directory`, `web_scrape`, `query_url`, `batch_commands` |
| Memory (always on) | -- | `save_memory`, `search_memory` |
| Code search | find, grep, class, function, definition... | `search_code`, `find_files`, `search_code_structural`, `list_symbols` |
| Web | URL, browse, scrape, research... | `web_crawl`, `internet_search`, `search_web_index` |
| Download | download, .gguf, huggingface... | `download_file` |
| DeviantArt | deviantart, artwork download, art gallery... | `download_deviantart` |
| YouTube | youtube, video download, playlist... | `download_youtube` |
| Tool results | previous result, earlier, recall result... | `search_tool_results` |
| MCP | connect mcp, add tools, discover, available tools... | `connect_mcp_server`, `discover_tools` |
| SSH | ssh, scp, remote host/server, deploy... | 7 SSH tools |
| Browser | click, form, navigate... | `browse_web` |
| System info | gpu, vram, hardware, specs... | `get_system_info` |
| Diagram | network diagram, topology diagram... | `generate_network_diagram` |
| Llama updates | update llama, ik_llama update... | `check_llama_updates` |
| Video | generate video, ltx, animate... | `generate_video` |
| Knowledge | knowledge, document, uploaded... | `search_knowledge` |
| Sub-agent (conditional) | image, photo, screenshot... (when !preset.vision) | `analyze_image` |

---

## Files Modified (summary)

| File | Change |
|------|--------|
| `server/src/config/toolDefs/core.ts` | Remove `search_web_index` from `MEMORY_TOOLS` |
| `server/src/config/toolDefs/web.ts` | Add `search_web_index` to `WEB_TOOLS`, remove `discover_tools` and `search_tool_results`, add `TOOL_RESULT_TOOLS` export |
| `server/src/config/toolDefs/system.ts` | Add `discover_tools` to `MCP_TOOLS` |
| `server/src/config/toolDefs/index.ts` | Add `TOOL_RESULT_TOOLS` barrel export |
| `server/src/config/toolDefinitions.ts` | Add `TOOL_RESULT_TOOLS` re-export |
| `server/src/services/toolRouter.ts` | Trim download trigger, update discover trigger to use `MCP_TOOLS`, add tool-results trigger, import `TOOL_RESULT_TOOLS` |
| `server/src/services/systemPrompt.ts` | Remove `search_web_index` from proactive guidance |
| `src/utils/toolGroups.ts` | Reorganize groups to match backend |
| `CLAUDE.md` | Update tool groups table |

## Testing

- Run existing tool router tests: `cd server && bun test src/services/toolRouter.test.ts`
- Verify `search_web_index` appears in tool list when web keywords used
- Verify `search_tool_results` appears when "previous result" keyword used
- Verify `download_youtube` does NOT appear for generic "download this file" queries
- Verify `discover_tools` appears when MCP keywords used
- Check Toolbox tab in settings shows updated groupings
