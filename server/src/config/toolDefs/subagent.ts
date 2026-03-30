import type { ToolDefinition } from "../../types/index.js";

/**
 * Sub-agent tools — capabilities delegated to specialised models.
 *
 * These tools are conditionally injected when the active model lacks
 * a capability that is available via a sub-agent (e.g. vision).
 */
export const SUB_AGENT_TOOLS: ToolDefinition[] = [
  {
    name: "analyze_image",
    description:
      "Analyze an image using a vision-capable AI model. Use this when the user uploads or " +
      "references an image and you need to understand its contents. A separate vision model " +
      "processes the image and returns a text description. " +
      "Use the uploaded image (no image_path needed) unless analyzing a specific file on disk.",
    parameters: {
      type: "object",
      properties: {
        prompt: {
          type: "string",
          description:
            "What to analyze about the image. Be specific: " +
            "'read the text in this screenshot', 'describe the UI layout', " +
            "'identify the error message', 'what objects are visible'. " +
            "Default: general description.",
        },
        image_path: {
          type: "string",
          description:
            "Absolute path to an image file on disk. Omit to use the image the user uploaded in this message.",
        },
      },
    },
    riskTier: "read",
  },
];
