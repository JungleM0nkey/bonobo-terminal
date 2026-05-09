/**
 * Public surface for `services/chat`.
 *
 * External callers (routes, tools, other services) MUST import from this
 * barrel so that internal moves under `services/chat/**` do not ripple out
 * to the rest of the codebase. Tests under `server/src/__tests__/` may
 * still import deep paths to keep their reach into internals explicit.
 *
 * Keep this list narrow — only the symbols actually consumed externally.
 */

export {
  orchestrateChat,
  prepareOrchestration,
  getActivePreset,
  type PreOrchestrationParams,
  type PreOrchestrationResult,
  type SamplingParams,
  type RequestInputs,
  type SessionContext,
  type OrchestrationMeta,
  type ChatOrchestrationParams,
} from "./chatOrchestrator.js";

export {
  truncateContent,
  computePromptBudget,
  estimateTokens,
  estimateMessagesTokens,
} from "./context/index.js";
