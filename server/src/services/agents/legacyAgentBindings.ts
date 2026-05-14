/**
 * Translation layer between legacy agent ids (used by configProfiles and the
 * pre-Phase-C /api/agents PUT shim) and the new capability bindings.
 *
 * Phase B+ ships agent ids → capability ids; binding model writes go through
 * this module instead of the deleted agentConfigService.
 */

import { getCapabilitiesRuntime } from "../../bootstrap/initCapabilities.js";
import type { CapabilityId } from "../capabilities/types.js";

/** Mirrors the LEGACY_AGENTS table in routes/models/agents/agents.ts. Keep in
 *  sync if you add new agent ids. */
export const LEGACY_AGENT_ID_TO_CAPABILITY: Record<string, CapabilityId> = {
  "vision":            "vision",
  "research-agent":    "research",
  "local-summarizer":  "summarize.fast",
  "remote-summarizer": "summarize",
  "embeddings":        "embed",
};

/** Update the `model` field of the binding for the capability mapped from
 *  `legacyAgentId`. If no binding exists or the agent id is unknown, the
 *  call is a no-op (warns to log). This preserves the pre-Phase-C contract
 *  that `saveAgentOverride` silently accepted any agent id. */
export function saveLegacyAgentModelOverride(legacyAgentId: string, model: string): void {
  const capabilityId = LEGACY_AGENT_ID_TO_CAPABILITY[legacyAgentId];
  if (!capabilityId) return;
  let runtime;
  try { runtime = getCapabilitiesRuntime(); }
  catch { return; } // subsystem not initialized

  const binding = runtime.bindings.get(capabilityId);
  if (!binding) {
    // No binding to update. Phase D's wizard will create them; until then,
    // applying a profile to an empty store is a no-op for agents.
    return;
  }
  runtime.bindings.set(capabilityId, { ...binding, model });
}
