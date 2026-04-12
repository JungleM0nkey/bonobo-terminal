/**
 * analyze_image — Sub-agent tool for vision-delegated image analysis.
 *
 * When the active LLM model lacks vision, this tool delegates image analysis
 * to a vision-capable model (melmbox Ollama or remote API). The primary model
 * calls this tool like any other — the sub-agent runs a single-shot inference
 * and returns a text description.
 */

import { existsSync } from "fs";
import { resolve } from "path";
import { registerTool } from "../../services/tools/toolExecutor.js";
import { visionAgent } from "../../services/agents/visionAgent.js";

registerTool("analyze_image", async (args, context) => {
  const prompt = String(
    args.prompt ?? "Describe this image in detail. Note any text, UI elements, diagrams, or notable features.",
  );

  // Resolve image path: explicit arg > uploaded image from context
  let imagePath = String(args.image_path ?? "").trim();
  if (!imagePath) {
    imagePath = context.uploadedImagePath ?? "";
  }

  // Handle "attached" shorthand from system prompt instructions
  if (imagePath === "attached") {
    imagePath = context.uploadedImagePath ?? "";
  }

  if (!imagePath) {
    return "Error: no image available. Ask the user to upload an image or provide an image_path.";
  }

  // Resolve relative paths against cwd
  const resolved = imagePath.startsWith("/") ? imagePath : resolve(context.cwd, imagePath);

  if (!existsSync(resolved)) {
    return `Error: image file not found: ${resolved}`;
  }

  // Validate it's an image by extension (must match visionAgent's EXT_TO_MIME)
  const ext = resolved.split(".").pop()?.toLowerCase() ?? "";
  const imageExts = new Set(["jpg", "jpeg", "png", "webp", "gif"]);
  if (!imageExts.has(ext)) {
    return `Error: unsupported image format (.${ext}). Supported: jpg, jpeg, png, webp, gif.`;
  }

  context.onProgress?.("Analyzing image with vision model...");

  const description = await visionAgent.analyzeImage(
    resolved,
    prompt,
    1024,
    context.signal,
  );

  if (!description) {
    return (
      "Error: vision analysis failed. No vision-capable model is currently available. " +
      "The melmbox Ollama vision model may be offline and no remote fallback is configured. " +
      "The user can switch to a vision-capable model preset to view images directly."
    );
  }

  return description;
});
