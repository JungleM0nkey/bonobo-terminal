/**
 * Public surface for `services/chat/context`.
 *
 * Replaces the old monolithic `contextManager.ts`. The split is:
 *  - tokenEstimator: pure token math
 *  - truncate: head/tail content truncation + tool-result truncation helper
 *  - budget: prompt-budget arithmetic
 *  - messageGrouping: logical group structure + oldest-first trim
 *  - smartTrim: embedding-relevance trim with optional summarisation
 *  - codeDetection: `isCodeRelated` heuristic
 *  - conversationCompactor / toolResultAger: rolling-summary + ageing layers
 */

export { estimateTokens, estimateMessagesTokens } from "./tokenEstimator.js";
export { truncateContent, truncateToolResults } from "./truncate.js";
export { computePromptBudget } from "./budget.js";
export {
  buildGroups,
  trimMessages,
  type MessageGroup,
} from "./messageGrouping.js";
export { smartTrimMessages } from "./smartTrim.js";
export { isCodeRelated, CODE_RELATED_PATTERN } from "./codeDetection.js";
export { ageToolResults } from "./toolResultAger.js";
export { compactIfNeeded, SUMMARY_SENTINEL } from "./conversationCompactor.js";
