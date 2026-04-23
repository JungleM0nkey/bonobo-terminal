# Phase 3 — Toggle Activation + Router Filter (SINGLE-SESSION)

**Feature spec reference:** `claudedocs/design_toolbox_builtin_tools_redesign_20260422.md` §4.3, §4.4, §4.6, §4.8, §6 Phase 3
**Exit criteria:** P3-T1..P3-T4 all `done`; P3-LOCK also `done`; every inlined AC below confirmed.
**Estimated effort:** 8–10 hours (feature spec §6).
**Commit strategy:** all 4 P3 tasks on `feat/toolbox-redesign`. The feature PR is opened at the end of the full rollout (after P4-T2), not here.
**Single-session constraint:** BEFORE claiming any P3-T*, claim the P3-LOCK sentinel row. Only one session may own P3-LOCK. The other session must skip Phase 3 until P3-LOCK becomes `done`.

---

## P3-T1 — Router filter + PUT orphan stripping + cache reload

**Deliverables:**

- EDIT `server/src/services/tools/toolRouter.ts` at `selectToolsWithMeta` (around line 218, after the `DISCOVERABLE_TOOL_NAMES` filter, before the tool-cap truncation):
  ```typescript
  // After: const loadedTools = tools.filter(t => !DISCOVERABLE_TOOL_NAMES.has(t.name));
  import { getDisabledTools } from "../../config/builtinToolState.js";   // top of file
  const disabled = getDisabledTools();
  const filteredTools = loadedTools.filter((t) => {
    // Always-on tools are never filtered, even if user disabled them —
    // UI enforces non-toggleability; this is the defense-in-depth backstop.
    if (ALWAYS_ON_TOOL_NAMES.has(t.name)) return true;
    return !disabled.has(t.name);
  });
  // Use filteredTools (rename or reassign) for the rest of the function.
  ```
- EDIT `server/src/routes/toolbox.ts` at the `PUT /toolbox/builtin-tools` handler (lines 13–21):
  ```typescript
  import { ALL_TOOL_DEFINITIONS } from "../config/toolDefinitions.js";
  import { reloadDisabledTools } from "../config/builtinToolState.js";
  import { log } from "../utils/logger.js";   // or equivalent; grep for existing log import

  toolboxRoutes.put("/toolbox/builtin-tools", async (c) => {
    const body = await c.req.json<{ builtinTools?: string[] }>();
    const tools = body.builtinTools ?? [];
    if (!Array.isArray(tools)) {
      return c.json({ error: "builtinTools must be an array" }, 400);
    }
    // Orphan-name stripping (AC-B12)
    const validNames = new Set(ALL_TOOL_DEFINITIONS.map((t) => t.name));
    const kept = tools.filter((n) => validNames.has(n));
    const dropped = tools.filter((n) => !validNames.has(n));
    if (dropped.length > 0) {
      log.warn(`[toolbox] PUT /toolbox/builtin-tools: dropped ${dropped.length} unknown tool(s): ${dropped.join(", ")}`);
    }
    saveJson(BUILTIN_TOOLS_PATH, { builtinTools: kept });
    reloadDisabledTools();
    return c.json({ ok: true });
  });
  ```

**Acceptance criteria (inlined from feature spec §7.1):**

- **AC-B6**: With `builtin-tools.json` containing `{ "builtinTools": ["web_crawl"] }`: `selectToolsWithMeta("crawl https://x")` returned tool list does NOT contain `web_crawl`. — validated in P3-T2.
- **AC-B7**: With `builtin-tools.json` containing `{ "builtinTools": ["exec_command"] }`: `selectToolsWithMeta("run ls")` still contains `exec_command` (always-on override). — validated in P3-T2.
- **AC-B8**: After `PUT /api/toolbox/builtin-tools` writes a new list, the next `selectToolsWithMeta` call observes the update (cache invalidation). — validated in P3-T2.
- **AC-B12**: `PUT /api/toolbox/builtin-tools` with an unknown tool name (e.g., `"old_renamed_tool"`) succeeds (HTTP 200), strips the unknown name, and emits a `log.warn`. The persisted list contains only valid names. — validated in P3-T2.

**Verification commands:**
```bash
cd server && bun run typecheck
cd server && bun test src/__tests__/services/tools/   # existing tests must stay green
```

**blockedBy:** P2-T6, P2-T7 (Phase 2 must be complete first).
**Blocks:** P3-T2, P3-T3.

**Notes / gotchas:**
- The filter insertion goes AFTER the discoverable filter (line 218) and BEFORE `const MAX_TOOLS = isRemote ? 24 : 16;` (line 221). Insert carefully — `selectToolsWithMeta` has multiple branches.
- Check the existing `log` import convention. If `server/src/utils/logger.ts` doesn't exist, grep for `log.warn` usage across the codebase to find the right import.
- The orphan-stripping silently drops unknowns with a warn — don't return HTTP 400 on unknown names (existing profiles with renamed tools must still load).

---

## P3-T2 — Backend tests (`toolRouterDisabled.test.ts` + `toolboxPutValidation.test.ts`)

**Deliverables:**

- CREATE `server/src/__tests__/services/tools/toolRouterDisabled.test.ts`:
  ```typescript
  import { describe, it, expect, beforeEach, afterAll } from "bun:test";
  import { writeFileSync, readFileSync } from "node:fs";
  import { join } from "node:path";
  import { SERVER_DATA_DIR } from "../../../config/paths.js";
  import { __resetDisabledCacheForTests, reloadDisabledTools } from "../../../config/builtinToolState.js";
  import { selectToolsWithMeta } from "../../../services/tools/toolRouter.js";

  const PATH = join(SERVER_DATA_DIR, "builtin-tools.json");
  const backup = readFileSync(PATH, "utf-8");

  function setDisabled(list: string[]) {
    writeFileSync(PATH, JSON.stringify({ builtinTools: list }));
    reloadDisabledTools();
  }

  describe("toolRouter disabled-list filter", () => {
    beforeEach(() => __resetDisabledCacheForTests());
    afterAll(() => writeFileSync(PATH, backup));

    it("AC-B6: disabled web_crawl is absent from selectToolsWithMeta('crawl https://x')", () => {
      setDisabled(["web_crawl"]);
      const { tools } = selectToolsWithMeta("crawl https://example.com");
      const names = tools.map((t) => t.name);
      expect(names).not.toContain("web_crawl");
    });

    it("AC-B7: disabled exec_command STILL appears (always-on override)", () => {
      setDisabled(["exec_command"]);
      const { tools } = selectToolsWithMeta("run ls");
      const names = tools.map((t) => t.name);
      expect(names).toContain("exec_command");
    });

    it("AC-B8: after writing a new disabled list + reload, next call sees update", () => {
      setDisabled([]);
      const before = selectToolsWithMeta("crawl https://x").tools.map((t) => t.name);
      expect(before).toContain("web_crawl");
      setDisabled(["web_crawl"]);
      const after = selectToolsWithMeta("crawl https://x").tools.map((t) => t.name);
      expect(after).not.toContain("web_crawl");
    });
  });
  ```
- CREATE `server/src/__tests__/routes/toolboxPutValidation.test.ts`:
  ```typescript
  import { describe, it, expect } from "bun:test";
  import { Hono } from "hono";
  import { toolboxRoutes } from "../../routes/toolbox.js";

  const app = new Hono().route("/api", toolboxRoutes);

  describe("PUT /api/toolbox/builtin-tools — AC-B12 orphan stripping", () => {
    it("unknown tool name is stripped; HTTP 200 returned", async () => {
      const putRes = await app.request("/api/toolbox/builtin-tools", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ builtinTools: ["web_crawl", "old_renamed_tool"] }),
      });
      expect(putRes.status).toBe(200);

      const getRes = await app.request("/api/toolbox/builtin-tools");
      const body = (await getRes.json()) as { builtinTools: string[] };
      expect(body.builtinTools).toEqual(["web_crawl"]);
      expect(body.builtinTools).not.toContain("old_renamed_tool");

      // Restore
      await app.request("/api/toolbox/builtin-tools", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ builtinTools: [] }),
      });
    });
  });
  ```

**Acceptance criteria (inlined from feature spec §7.1):**

- **AC-B6**: disabled web_crawl absent from selectToolsWithMeta. — test above.
- **AC-B7**: disabled exec_command still present (always-on override). — test above.
- **AC-B8**: cache invalidation after write. — test above.
- **AC-B12**: `PUT /api/toolbox/builtin-tools` with an unknown tool name succeeds (HTTP 200), strips the unknown name, and emits a `log.warn`. The persisted list contains only valid names. — test above.

**Verification commands:**
```bash
cd server && bun test src/__tests__/services/tools/toolRouterDisabled.test.ts
cd server && bun test src/__tests__/routes/toolboxPutValidation.test.ts
```

**blockedBy:** P3-T1.
**Blocks:** —

**Notes / gotchas:**
- Backup/restore of `server/data/builtin-tools.json` is critical — a failed run should not leave the file in a broken state.

---

## P3-T3 — Activate `ToolRow` toggle + optimistic PUT + refetch-on-focus

**Deliverables:**

- EDIT `src/components/settings/ToolRow.tsx`:
  - Remove `disabled` from `<SquareToggle>`.
  - Toggle `onChange` fires `e.stopPropagation()`, then `onToggleEnable(tool, !tool.enabled)`.
  - While `isPending === true`, render row with reduced opacity (`opacity: 0.6`).
- EDIT `src/components/settings/BuiltinToolsSection.tsx`:
  - Implement `onToggleEnable(tool, nextEnabled)`:
    1. Update local `pendingToggleNames` set + optimistically update `catalog.disabledTools`.
    2. `PUT /api/toolbox/builtin-tools` with the updated list.
    3. On 200: clear from `pendingToggleNames`.
    4. On error: revert optimistic state; flash inline error text `"save failed — try again"` on the row.
    5. **Timer discipline (R-E2)**: single `errorTimerRef` per-row; clear before setting new one.
  - **Refetch-on-focus (F1 multi-tab safety)**:
    - Add `useEffect`: attach `visibilitychange` listener on `document` and `focus` listener on `window`.
    - On refocus: re-fetch `GET /api/toolbox/tools` to catch changes made by the other tab.

**Acceptance criteria (inlined from feature spec §7.2):**

- **AC-F9**: Flipping the toggle on `web_crawl` (a) fires `PUT /api/toolbox/builtin-tools` with `["web_crawl"]` in the body within 100 ms, (b) persists across reload.
- **AC-F10**: Mocking PUT to return 500: toggle reverts to its prior state within one React commit; inline error text "save failed — try again" appears briefly. **Retry within 2 s replaces, not stacks, the error element (single error DOM node).**
- **AC-F16**: **Multi-tab safety (F1)**: simulate a second tab by PUTting `["web_crawl"]` directly to the backend while the drawer is focused; blur → refocus the drawer; the UI refetches and `web_crawl` shows as disabled without manual reload. — validated in P3-T4 Playwright.

**Verification commands:**
```bash
cd src && bun run typecheck
```

**blockedBy:** P3-T1.
**Blocks:** P3-T4.

**Notes / gotchas:**
- The `PUT` body is the FULL disabled list (not a delta). On each toggle flip, build the new list from local state + toggle → PUT the whole thing.
- The `visibilitychange` listener fires on both tab-hide AND tab-show; gate on `document.visibilityState === "visible"`.

---

## P3-T4 — `SettingsDrawer.profileError` + Playwright extension

**Deliverables:**

- EDIT `src/components/settings/SettingsDrawer.tsx`:
  - Refactor `applyProfileToFrontend` (lines 116–151) to inspect the response of the `PUT /api/toolbox/builtin-tools` call:
    - On success: `setBuiltinToolsRefreshKey((k) => k + 1)` (from P2-T5).
    - On failure: `setProfileError("Profile restore partially failed: tool list could not be saved.")`.
  - Add local state: `const [profileError, setProfileError] = useState<string | null>(null);`
  - Render at the top of the drawer body (inside the content area, before any tabs):
    ```tsx
    {profileError && (
      <Alert color="red" variant="light" withCloseButton onClose={() => setProfileError(null)}>
        {profileError}
      </Alert>
    )}
    ```
- EXTEND `tests/e2e/toolbox-builtin-tools.spec.ts` with AC-F9, AC-F10, AC-F14, AC-F16, AC-F17 test cases (use Playwright's `page.route()` for PUT mocking; use backend API calls for multi-tab simulation).

**Acceptance criteria (inlined from feature spec §7.2):**

- **AC-F9**: Flipping the toggle on `web_crawl` fires `PUT /api/toolbox/builtin-tools` with `["web_crawl"]` in the body within 100 ms, (b) persists across reload.
- **AC-F10**: Mocking PUT to return 500: toggle reverts within one React commit; inline "save failed — try again" appears briefly; retry within 2 s replaces, not stacks, the error element.
- **AC-F14**: Profile restore with disabled list `["web_crawl", "generate_video"]`: both rows show disabled after restore; if the PUT is mocked to fail, no re-fetch fires and the drawer-level profile-restore `<Alert>` appears.
- **AC-F16**: **Multi-tab safety (F1)**: simulate a second tab by PUTting `["web_crawl"]` directly to the backend while the drawer is focused; blur → refocus the drawer; the UI refetches and `web_crawl` shows as disabled without manual reload.
- **AC-F17**: **Modal reactive state**: open the modal for `web_crawl`; while the modal is open, toggle the row's `SquareToggle` off; the modal's metadata row re-renders to show the new enabled state without the user closing and re-opening.

**Verification commands:**
```bash
cd src && bun run typecheck
cd src && bun run lint:css
bun run test:e2e
```

**blockedBy:** P3-T3.
**Blocks:** —

**Notes / gotchas:**
- **When P3-T4 is marked `done`, also set P3-LOCK → `done`** in STATUS.md (per AGENTS.md step 10).
- `<Alert>` is imported from `@bonobo/ui`.
