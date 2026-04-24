import { test } from "@playwright/test";

test.skip("approval modal renders tool title with snake_case sub-badge", async () => {
  // Deferred to follow-up. See docs/superpowers/specs/2026-04-23-builtin-tool-annotations-design.md §7 #6.
  //
  // Why deferred: triggering a real LLM-driven approval flow requires either a deterministic
  // LLM stub (not currently in the e2e harness) or a hardcoded API mock. Either is a separate
  // infrastructure investment beyond P2's scope.
  //
  // Production behaviour for this PR is locked by:
  //   - Manual smoke on dev (Task 6 step 12)
  //   - Typecheck pass on both workspaces (server + src)
  //   - Unit test in server/src/__tests__/services/systemPrompt.test.ts (formatToolForPrompt strip)
  //   - Drift assertion + WS-payload integration via server/src/__tests__/config/toolDefs/driftAssertion.test.ts
});
