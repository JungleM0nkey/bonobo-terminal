/**
 * Strip Qwen3 <think>...</think> reasoning blocks from model output.
 *
 * Shared by summarizerService and visionAgent — both call secondary models
 * that may emit thinking blocks in their responses.
 */
export function stripThinkingBlock(text: string): string {
  // Strip closed <think>...</think> blocks
  let cleaned = text.replace(/<think>[\s\S]*?<\/think>\s*/gi, "");
  // Strip unclosed <think> (e.g. from token truncation mid-thought)
  cleaned = cleaned.replace(/<think>[\s\S]*/gi, "");
  return cleaned.trim();
}
