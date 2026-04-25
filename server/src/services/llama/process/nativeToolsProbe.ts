import { LLM_BASE_URL } from "../client/llmService.js";
import { createLogger } from "../../../utils/logger.js";
import { getErrorMessage } from "../../../utils/errorMessage.js";

const log = createLogger("llama");

/**
 * Probe llama-server's `/props` endpoint for native tool-calling support.
 *
 * The server reports a non-empty `chat_template_tool_use` string when the
 * loaded model + chat template support OpenAI-style tool calls. Pure network
 * IO — caller owns caching/dedup of the result.
 */
export async function probeNativeToolSupport(): Promise<boolean> {
  try {
    const res = await fetch(`${LLM_BASE_URL}/props`, {
      signal: AbortSignal.timeout(2000),
    });
    if (!res.ok) return false;
    const props = await res.json() as Record<string, unknown>;
    const supported = "chat_template_tool_use" in props
      && typeof props.chat_template_tool_use === "string"
      && props.chat_template_tool_use.length > 0;
    log.info(`native tool calling support: ${supported}`);
    return supported;
  } catch (err) {
    log.debug(`failed to fetch /props for native tool support check: ${getErrorMessage(err)}`);
    return false;
  }
}
