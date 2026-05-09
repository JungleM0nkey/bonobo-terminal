/**
 * Hot-swap llama-server to the named preset. In router mode this is non-disruptive;
 * otherwise it stops + starts.
 */

import { registerTool } from "../../services/tools/toolExecutor.js";
import { llamaManager } from "../../services/llama/process/llamaManager.js";

interface Args {
  presetId?: string;
}

registerTool("swap_active_model", async (rawArgs) => {
  const args = (rawArgs ?? {}) as Args;
  if (!args.presetId) throw new Error("swap_active_model: 'presetId' required");
  const before = llamaManager.getConfig().activePresetId;
  await llamaManager.swap(args.presetId);
  return JSON.stringify({
    active: { presetId: args.presetId },
    swappedFrom: before,
  });
});
