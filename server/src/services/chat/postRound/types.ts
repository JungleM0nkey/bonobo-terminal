import type { ChatMessage } from "../../../types/index.js";
import type { RoundStateStore, executeRound } from "../roundExecutor.js";
import type { RetryBudget } from "../shared/retryBudget.js";

export type RoundExecResult = Awaited<ReturnType<typeof executeRound>>;

export interface RoundUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
}

export type PostRoundDecision =
  | { kind: "return" }
  | { kind: "continue"; messages: ChatMessage[] }
  | { kind: "finalize" };

export interface PostRoundContext {
  result: RoundExecResult;
  roundUsage: RoundUsage | null;
  effectiveMaxTokens: number;
  currentMessages: ChatMessage[];
  roundState: RoundStateStore;
  isFollowUpRound: boolean;
  isLocalRequest: boolean;
  remoteConfig: { baseUrl: string; authHeader: string; modelId: string } | undefined;
  maxRoundsRemaining: number;
  roundNumber: number;
  conversationId: string;
  logTag: string;
  writeSSE: (data: string) => Promise<void>;
  retryBudget: RetryBudget;
}
