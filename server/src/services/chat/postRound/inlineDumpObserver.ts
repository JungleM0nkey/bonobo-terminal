import { createLogger } from "../../../utils/logger.js";
import { INLINE_DUMP_THRESHOLD } from "../shared/orchestratorConstants.js";
import type { PostRoundContext } from "./types.js";

const log = createLogger("orchestrator");

/**
 * Warn when the model dumps large content without using file-writing tools.
 * The dispatcher only invokes this inside the `!hasToolCalls` branch.
 * Pure side-effect logger — never affects the decision flow.
 */
export function observeInlineDump(ctx: PostRoundContext): void {
  const { result, roundState, conversationId, logTag } = ctx;
  if (
    result.assistantContent &&
    result.assistantContent.length > INLINE_DUMP_THRESHOLD &&
    !roundState.hasUsedToolName("write_file") &&
    !roundState.hasUsedToolName("exec_script")
  ) {
    log.warn(
      `${logTag} Large inline content (${result.assistantContent.length} chars) without write_file — model may be dumping code inline`,
      conversationId,
    );
  }
}
