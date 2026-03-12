# Bonobo Terminal — Production Readiness Roadmap

**Generated:** 2026-03-10
**Based on:** [AUDIT-2026-03-10.md](./AUDIT-2026-03-10.md)
**Audit verification:** 44 of 45 findings CONFIRMED by specialist agents. 1 DISPUTED (CRIT-7 timer — already fixed). 10 additional issues discovered.

---

## Overview

The codebase has 67 backend files, 37 frontend files, and 174 passing tests. Phases 1–3 are complete, Phase 4 is partial. The core blocker is that **frontend and backend are disconnected** — tool approval, message persistence, and conversation sync are all implemented independently but never wired together. Security hardening and resource cleanup round out the remaining work.

**Total items:** 48 (8 critical, 14 high, 13 medium, 10 low, 3 build/config)
**Estimated sprints:** 4 (one-week sprints)

---

## Sprint 1 — Core Functionality (Unblock the Product)

> **Goal:** Make the assistant actually work end-to-end. After this sprint, users can execute tools, persist conversations, and see tool results correctly.

### S1.1 — Wire Tool Approval Flow [CRIT-1] ✅
**Files:** `src/components/layout/ChatPanel.tsx`, `src/hooks/useToolApproval.ts`, `src/components/chat/ToolCallCard.tsx`
**What:** Import `useToolApproval` in ChatPanel, render `ToolCallCard` for each pending approval from the Zustand store. All implementation exists — this is pure wiring.
**Effort:** Small
**Impact:** Unblocks ALL tool execution (exec_command, write_file, SSH). Without this, the product is non-functional.

### S1.2 — Wire Message Persistence [CRIT-2] ✅
**Files:** `src/hooks/useChat.ts`, `src/services/storageService.ts`
**What:** Call `storageService.saveMessage()` after adding user messages and after finalizing assistant messages in the `onDone` callback. Add import for `storageService`.
**Effort:** Small
**Impact:** Messages survive page refresh. Currently all history is lost.

### S1.3 — Wire Frontend-Backend Conversation Sync [CRIT-3] ✅
**Files:** `src/hooks/useConversations.ts`, `src/components/layout/ChatPanel.tsx`, `src/services/api.ts`
**What:** Call `POST /api/conversations` on creation, `DELETE /api/conversations/:id` on deletion. Pass CWD through. Import `apiFetch`.
**Effort:** Medium
**Impact:** Tool CWD is correct (not defaulting to $HOME). Server resources cleaned up on delete.

### S1.4 — Fix tool_result [object Object] Rendering [HIGH-9] ✅
**Files:** `src/hooks/useChat.ts`
**What:** Change `data.result` interpolation to access `.content` when result is an object: `typeof data.result === 'string' ? data.result : data.result.content`
**Effort:** Trivial
**Impact:** Tool results display correctly instead of "[object Object]".

### S1.5 — Fix ContentPart[] Sent as Raw Objects [HIGH-10] ✅
**Files:** `src/services/chatService.ts`
**What:** Replace inline history mapping in `streamChat` with `history: serializeHistory(history)` (already used in `streamChatWithFile`).
**Effort:** Trivial
**Impact:** Conversations with images no longer 400 on subsequent messages.

### S1.6 — Handle tool_calls SSE Event [LOW-8] ✅
**Files:** `src/services/chatService.ts`, `src/hooks/useChat.ts`
**What:** Add SSE handler for `type === "tool_calls"` events. Display in-progress tool calls in the chat UI.
**Effort:** Small
**Impact:** Users see which tools are being called (currently silently discarded).

### S1.7 — Fix Client Disconnect Infinite Loop [HIGH-5] ✅
**Files:** `server/src/routes/chat.ts`
**What:** Add `streamClosed` flag. Set to `true` when `writeSSE()` throws. Break both inner `for` and outer `while` loops. Also fix in `/chat/upload` handler (duplicate logic).
**Effort:** Small
**Impact:** Prevents wasting up to 10 LLM rounds on dead connections.

### S1.8 — Fix Concurrent Chat Request Corruption [HIGH-2] ✅
**Files:** `server/src/routes/chat.ts`
**What:** Add per-conversation mutex (promise chain pattern) to serialize `POST /chat` requests per conversationId.
**Effort:** Small
**Impact:** Prevents session state corruption under concurrent use.

**Sprint 1 Definition of Done:** User can send a message, approve tool calls via UI, see correct tool results, refresh page without losing history, and delete conversations cleanly.

---

## Sprint 2 — Security Hardening

> **Goal:** Close all path traversal, SSRF, and injection vulnerabilities.

### S2.1 — Fix Symlink Path Traversal [CRIT-4] ✅
**Files:** `server/src/tools/pathGuard.ts`, `server/src/tools/readFile.ts`, `server/src/tools/writeFile.ts`
**What:** After `resolve()`, call `realpathSync()` to follow symlinks, then re-check the relative path. Note: readFile.ts and writeFile.ts inline the guard logic — update all three files.
**Effort:** Small

### S2.2 — Add SSH Path Validation [CRIT-5] ✅
**Files:** `server/src/tools/sshReadFile.ts`, `server/src/tools/sshWriteFile.ts`
**What:** Reject null bytes, require absolute paths, block sensitive system directories (`/etc/shadow`, `/boot`, `/proc`).
**Effort:** Small

### S2.3 — Validate LLM_BASE_URL at Startup [CRIT-6] ✅
**Files:** `server/src/services/llmService.ts`, `server/src/routes/models.ts`
**What:** Parse as URL, restrict to allowlist of safe hostnames. Centralize the constant in `llmService.ts` and import in `models.ts` (also fixes LOW-7).
**Effort:** Small

### S2.4 — Move Auth Token Out of WebSocket URL [CRIT-8] ✅
**Files:** `src/services/api.ts`, `src/hooks/useToolApproval.ts`, `src/services/terminalService.ts`, `server/src/index.ts`, `server/src/ws/approvalHandler.ts`, `server/src/ws/terminalHandler.ts`
**What:** Remove token from URL query. Send as first message after `ws.onopen`. Backend validates first frame before processing. Coordinated frontend+backend change.
**Effort:** Medium

### S2.5 — Use Full UUID for Tool Call IDs [CRIT-7 partial] ✅
**Files:** `server/src/services/streamInterceptor.ts`
**What:** Line 73: change `crypto.randomUUID().slice(0, 8)` to `crypto.randomUUID()`.
**Effort:** Trivial

### S2.6 — Validate CWD on Conversation Creation [HIGH-3] ✅
**Files:** `server/src/routes/conversations.ts`
**What:** Check that CWD exists, is a directory, is absolute, and is under `$HOME` or allowed root. Also change fallback from `/` to `process.cwd()` (fixes MED-13).
**Effort:** Small

### S2.7 — Block Dangerous SSH Tunnel Targets [HIGH-4] ✅
**Files:** `server/src/tools/sshTunnel.ts`
**What:** Maintain blocklist of dangerous addresses (169.254.169.254, metadata.google.internal, etc.). Reject tunnel creation to those targets.
**Effort:** Small

### S2.8 — Restrict History Roles to User/Assistant/Tool [MED-4] ✅
**Files:** `server/src/routes/chat.ts`
**What:** Change Zod schema from `z.enum(["user", "assistant", "tool", "system"])` to `z.enum(["user", "assistant", "tool"])`.
**Effort:** Trivial

### S2.9 — Fix Timing Side-Channel in Token Validation [MED-1] ✅
**Files:** `server/src/services/auth.ts`
**What:** Remove early `length !==` check. Use `crypto.timingSafeEqual` with Buffer padding for length-safe comparison.
**Effort:** Trivial

### S2.10 — Add Sandbox Output Size Limit [HIGH-1 + MED-6] ✅
**Files:** `server/src/services/sandbox.ts`
**What:** Replace `new Response(proc.stdout).text()` with streaming read capped at 1MB. Prevents OOM from unlimited command output.
**Effort:** Small

### S2.11 — Add History Array Size Limit [LOW-5] ✅
**Files:** `server/src/routes/chat.ts`
**What:** Add `.max(200)` to the history Zod schema.
**Effort:** Trivial

### S2.12 — Audit Markdown Renderer for XSS [MED-8] ✅
**Files:** `src/hooks/useChat.ts`, `src/components/chat/StreamingMarkdown.tsx`
**What:** Escape tool result content before markdown interpolation. Add DOMPurify for Mermaid SVG rendering path. Render tool results in code blocks.
**Effort:** Medium

**Sprint 2 Definition of Done:** All OWASP-relevant vulnerabilities patched. Penetration test on path traversal, SSRF, injection, and timing attacks passes.

---

## Sprint 3 — Resource Management & Stability

> **Goal:** Fix resource leaks, race conditions, and reliability issues.

### S3.1 — Add PTY Idle Timeout & Dead Process Cleanup [HIGH-6] ✅
**Files:** `server/src/services/ptyManager.ts`
**What:** (1) After `pipeOutput` exits (done=true), remove session from Map. (2) Add 2-hour idle timeout. (3) Add `.catch()` to pipeOutput calls (fixes LOW-3).
**Effort:** Small

### S3.2 — Close SFTP Sessions After Use [MED-5] ✅
**Files:** `server/src/services/sshManager.ts`
**What:** Call `sftp.end()` in finally blocks of `readFile` and `writeFile`, or cache one SFTP session per connection.
**Effort:** Small

### S3.3 — Fix MCP Reconnect Counter Reset [MED-3] ✅
**Files:** `server/src/services/mcpClient.ts`
**What:** Track reconnect attempts in a separate persistent Map that survives entry deletion/recreation.
**Effort:** Small

### S3.4 — Prefix MCP Tool Names [HIGH-7] ✅
**Files:** `server/src/services/toolExecutor.ts`
**What:** Prefix all MCP tool names with `mcp_` when exposing to the LLM.
**Effort:** Small

### S3.5 — Flush contentBuffer on Stream End [MED-2] ✅
**Files:** `server/src/services/streamInterceptor.ts`
**What:** When `isDone` is true, flush remaining contentBuffer regardless of `inThinking` state.
**Effort:** Small

### S3.6 — Make isStreaming Per-Conversation [HIGH-8] ✅
**Files:** `src/stores/appStore.ts`, `src/hooks/useChat.ts`, `src/components/layout/ChatPanel.tsx`
**What:** Change `isStreaming: boolean` to `streamingConversations: Set<string>`. Track AbortController per conversation in a Map. Update ChatPanel to check per-active-conversation.
**Effort:** Medium

### S3.7 — Fix Docker Volume Mount [MED-7] ✅
**Files:** `docker-compose.yml`
**What:** Change `auth-token:/app/server` to a file-level mount for `.auth-token` only, or use the `TA_AUTH_TOKEN` env var (already supported).
**Effort:** Small

### S3.8 — Add SSH runCommand Output Limit [NEW] ✅
**Files:** `server/src/services/sshManager.ts`
**What:** Cap `stdoutChunks`/`stderrChunks` buffering in `runCommand` (same OOM pattern as sandbox).
**Effort:** Small

**Sprint 3 Definition of Done:** No resource leaks under sustained use. PTY sessions auto-clean. SFTP channels released. MCP reconnects bounded.

---

## Sprint 4 — Polish, Tests & Build

> **Goal:** Frontend tests, UX fixes, tech debt cleanup, CI-ready build.

### S4.1 — Extract Shared SSE Parser [HIGH-13] ✅
**Files:** `src/services/chatService.ts`
**What:** Extract `readSSEStream(reader, callbacks, signal)` function. Both `streamChat` and `streamChatWithFile` call it.
**Effort:** Small

### S4.2 — Fix Smooth Scroll Jitter [HIGH-12] ✅
**Files:** `src/components/chat/ChatMessages.tsx`
**What:** Use `behavior: "instant"` during streaming, `"smooth"` only for new complete messages.
**Effort:** Trivial

### S4.3 — Bulk Add Conversations on Load [HIGH-14] ✅
**Files:** `src/stores/appStore.ts`, `src/hooks/useConversations.ts`
**What:** Add `bulkAddConversations` action. Load all conversations then set state once.
**Effort:** Small

### S4.4 — Fix deserializeContent Heuristic [HIGH-11] ✅
**Files:** `src/types/chat.ts`
**What:** After `JSON.parse`, validate the parsed structure has `ContentPart` shape (check for `type` field being "text" or "image_url").
**Effort:** Small

### S4.5 — Add Search Debounce & Memoize Filter [MED-9] ✅
**Files:** `src/components/chat/ChatSidebar.tsx`
**What:** Wrap filter in `useMemo`, add 300ms debounce on search input.
**Effort:** Trivial

### S4.6 — Fix ModelSelector useEffect Dependencies [MED-10] ✅
**Files:** `src/components/settings/ModelSelector.tsx`
**What:** Use `useAppStore.getState().model` inside the callback (not closure), set deps to `[setModel]`.
**Effort:** Trivial

### S4.7 — Convert ChatInput to Controlled Component [MED-11] ✅
**Files:** `src/components/chat/ChatInput.tsx`
**What:** Replace uncontrolled ref with `useState`. Remove direct DOM mutations.
**Effort:** Small

### S4.8 — Fix setTimeout Leak in InlineCodeBlock [LOW-10] ✅
**Files:** `src/components/chat/InlineCodeBlock.tsx`
**What:** Store timer in ref, clear on unmount via useEffect cleanup.
**Effort:** Trivial

### S4.9 — Remove Dead llmBaseUrl Frontend Setting [LOW-6] ✅
**Files:** `src/stores/appStore.ts`, `src/components/settings/SettingsDrawer.tsx`
**What:** Remove `llmBaseUrl`/`setLlmBaseUrl` from store and UI (server reads env at startup, no runtime API).
**Effort:** Trivial

### S4.10 — Fix OSC 133 Parser Marker Length [LOW-2] ✅
**Files:** `server/src/services/osc133Parser.ts`
**What:** Replace `remaining.includes(OSC133_A_ST)` with `remaining.startsWith(OSC133_A_ST, aIdx)`.
**Effort:** Trivial

### S4.11 — Fix e2e.test.ts TypeScript Error [BUILD] ✅
**Files:** `server/src/e2e.test.ts`
**What:** Remove unused `parseSSELines` import at line 12.
**Effort:** Trivial

### S4.12 — Add Root Build Script [BUILD] ✅
**Files:** `package.json`
**What:** Add `"build": "cd src && bun run build"` for CI/Docker consistency.
**Effort:** Trivial

### S4.13 — Remove Unnecessary Dockerfile COPY [LOW-9] ✅
**Files:** `Dockerfile`
**What:** Remove line 21 (`COPY server/src/types/ server/src/types/`).
**Effort:** Trivial

### S4.14 — Fix .env.example LAN IPs [MED-12] ✅
**Files:** `server/.env.example`
**What:** Replace `192.168.30.50` defaults with `localhost` or clearly commented placeholders.
**Effort:** Trivial

### S4.15 — Add Frontend Test Suite [TEST] ⏳ (deferred — large effort, separate sprint)
**Priority targets:**
- `src/hooks/useChat.ts` — SSE streaming, message parsing, state management
- `src/hooks/useToolApproval.ts` — WebSocket approval flow
- `src/services/chatService.ts` — API communication, SSE parsing
- `src/services/storageService.ts` — IndexedDB persistence
- `src/stores/appStore.ts` — Zustand state management
**Effort:** Large (zero existing frontend tests)

### S4.16 — Fix Object URL Memory Leak [NEW] ✅
**Files:** `src/components/chat/ChatInput.tsx`
**What:** Revoke previous URL in `handleFileSelect` before setting new one.
**Effort:** Trivial

### S4.17 — Add Error Boundary Around Chat Messages [NEW] ✅
**Files:** `src/components/layout/ChatPanel.tsx`
**What:** Wrap ChatMessages in a React error boundary with recovery UI.
**Effort:** Small

### S4.18 — Verify .auth-token in .gitignore [BUILD] ✅
**Files:** `.gitignore`
**What:** Confirm `server/.auth-token` is excluded from version control.
**Effort:** Trivial

**Sprint 4 Definition of Done:** Frontend test suite passing. Zero TypeScript errors. Root `bun run build` works. Docker build produces working container. All LOW/MED items resolved.

---

## Summary by Sprint

| Sprint | Items | Critical/High | Focus |
|--------|-------|---------------|-------|
| 1 | 8 | 3C + 3H | Core functionality — make the product work |
| 2 | 12 | 4C + 3H | Security — close all vulnerabilities |
| 3 | 8 | 2H | Stability — fix resource leaks and races |
| 4 | 18 | 4H | Polish — tests, UX, tech debt, build |

## Audit Discrepancies

| Finding | Audit Claim | Verification Result |
|---------|-------------|-------------------|
| CRIT-7 (timer) | Timer not cleared on approve/deny | **DISPUTED** — timer IS cleared via wrapped resolve callback at approvalHandler.ts:136 |
| All others | As documented | **CONFIRMED** with code evidence |

## Additional Issues Found (Not in Original Audit)

1. **SSH `runCommand` unbounded output** — same OOM pattern as sandbox (→ S3.8)
2. **Object URL memory leak** in ChatInput file attachment cycling (→ S4.16)
3. **No error boundary** around ChatMessages — StreamingMarkdown crash unmounts entire panel (→ S4.17)
4. **`sshManager.readFile` double-resolution** on truncation — minor, informational
5. **`ptyManager.createSession` CWD defaults to `/`** — same as MED-13 pattern
6. **Backend SSE streaming logic duplicated** between `/chat` and `/chat/upload` handlers (~130 lines each)
7. **`approvalHandler.ts` null-check missing** on `toolCall.arguments` before `Object.entries()`
8. **Stale closure risk** in useChat `sendMessage` empty dependency array
9. **`sandbox.ts` timer clearing** race between proc.kill and stdout.text() resolution
10. **Double `onDone` call** possible in chatService SSE parsing
