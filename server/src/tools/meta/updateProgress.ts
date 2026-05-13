/**
 * update_progress — meta-tool the model uses to write its own scratchpad of
 * done / remaining / note items mid-task. Phase F of
 * docs/roadmaps/2026-05-11-orchestrator-multi-step-finish-rate.md.
 *
 * The orchestrator splices the latest entry into the per-round system prompt
 * so the model can see its plan from a previous round without scrolling back
 * through tool results, and the forced-finalization manifest pulls from here
 * when present.
 *
 * Auto-approved (read tier) — it has no side effects outside the in-memory
 * progress store, and the model needs to be able to call it as often as it
 * likes without prompting the user.
 */
import { registerTool } from "../../services/tools/toolExecutor.js";
import { setProgress } from "../../services/chat/progressStore.js";

registerTool("update_progress", async (args, context) => {
  setProgress(context.convId, {
    done: args.done,
    remaining: args.remaining,
    note: args.note,
  });
  return "Progress updated.";
});
