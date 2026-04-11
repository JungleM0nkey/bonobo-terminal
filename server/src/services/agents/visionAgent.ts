/**
 * visionAgent.ts — Sub-agent service for image analysis via vision-capable models.
 *
 * When the active LLM preset lacks vision, this service delegates image analysis
 * to a vision-capable endpoint. Follows the same RemoteServiceClient pattern as
 * the summarizer service.
 *
 * Fallback chain:
 * 1. melmbox Ollama vision model (e.g. qwen2.5-vl:7b)
 * 2. Remote API with vision (Synthetic Qwen3.5-397B or similar)
 * 3. null (caller surfaces error to the model)
 */

import { readFile } from "fs/promises";
import { RemoteServiceClient } from "../../utils/RemoteServiceClient.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { stripThinkingBlock } from "../../utils/stripThinking.js";
import { createLogger } from "../../utils/logger.js";
import { MELMBOX_HOST } from "../../config/networkRegistry.js";
import { ALL_PRESETS } from "../../config/modelPresets.js";
import { getProxyForUrl } from "../../config/proxyConfig.js";

const log = createLogger("vision-agent");

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

const OLLAMA_BASE_URL =
  process.env.VISION_OLLAMA_URL ?? `http://${MELMBOX_HOST}:11434`;
const VISION_MODEL =
  process.env.VISION_MODEL ?? "gemma3:4b";

/** Timeout for Ollama vision requests.
 *  Set high to cover cold start (model loading into VRAM) on first call. */
const OLLAMA_TIMEOUT_MS = 60_000;
/** Timeout for remote API vision requests. */
const REMOTE_TIMEOUT_MS = 30_000;

// ---------------------------------------------------------------------------
// MIME type detection from file extension
// ---------------------------------------------------------------------------

const EXT_TO_MIME: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
};

function getMimeType(filePath: string): string {
  const ext = filePath.split(".").pop()?.toLowerCase() ?? "";
  return EXT_TO_MIME[ext] ?? "image/png";
}

// ---------------------------------------------------------------------------
// Ollama vision client
// ---------------------------------------------------------------------------

class VisionAgentClient extends RemoteServiceClient {
  constructor() {
    super({
      name: "VisionAgent",
      baseUrl: OLLAMA_BASE_URL,
      timeoutMs: OLLAMA_TIMEOUT_MS,
    });
  }

  /**
   * Analyze an image using a vision-capable model.
   *
   * Reads the image from disk, base64-encodes it, sends it to the vision
   * endpoint in OpenAI vision message format, and returns the text response.
   *
   * @param signal Optional AbortSignal for cancellation (from round timeout or user abort).
   * Returns null if all endpoints fail.
   */
  async analyzeImage(
    imagePath: string,
    prompt: string,
    maxTokens: number = 1024,
    signal?: AbortSignal,
  ): Promise<string | null> {
    // Read and encode image (async to avoid blocking event loop on large files)
    let base64: string;
    let mimeType: string;
    try {
      const buffer = await readFile(imagePath);
      base64 = buffer.toString("base64");
      mimeType = getMimeType(imagePath);
    } catch (err) {
      log.warn(`Failed to read image: ${getErrorMessage(err)}`);
      return null;
    }

    const dataUrl = `data:${mimeType};base64,${base64}`;

    // Build OpenAI vision message format
    const messages = [
      {
        role: "user" as const,
        content: [
          { type: "text" as const, text: prompt },
          { type: "image_url" as const, image_url: { url: dataUrl } },
        ],
      },
    ];

    // Try melmbox Ollama first
    const ollamaResult = await this.tryOllama(messages, maxTokens, signal);
    if (ollamaResult) return ollamaResult;

    // Try remote API fallback
    const remoteResult = await this.tryRemoteVision(messages, maxTokens, signal);
    if (remoteResult) return remoteResult;

    return null;
  }

  /**
   * Try vision analysis via melmbox Ollama.
   */
  private async tryOllama(
    messages: Array<{ role: string; content: unknown }>,
    maxTokens: number,
    signal?: AbortSignal,
  ): Promise<string | null> {
    try {
      const res = await this.fetch(
        "/v1/chat/completions",
        {
          method: "POST",
          body: JSON.stringify({
            model: VISION_MODEL,
            messages,
            stream: false,
            temperature: 0.3,
            max_tokens: maxTokens,
          }),
          signal,
        },
        OLLAMA_TIMEOUT_MS,
      );

      if (!res.ok) {
        const errText = await this.errorText(res);
        log.warn(`Ollama vision error ${res.status}: ${errText}`);
        return null;
      }

      const data = (await res.json()) as {
        choices?: Array<{
          message?: { content?: string };
          finish_reason?: string;
        }>;
      };

      if (data.choices?.[0]?.finish_reason === "length") {
        log.warn("Ollama vision: response truncated");
        // Still return truncated response — partial description is better than nothing
      }

      const raw = data.choices?.[0]?.message?.content?.trim() ?? "";
      const cleaned = stripThinkingBlock(raw);
      if (!cleaned) {
        log.warn("Ollama vision: empty response");
        return null;
      }

      log.info(`Ollama vision: ${cleaned.length} chars via ${VISION_MODEL}`);
      return cleaned;
    } catch (err) {
      log.warn(`Ollama vision failed: ${getErrorMessage(err)}`);
      return null;
    }
  }

  /**
   * Try vision analysis via a remote API that supports vision.
   * Finds the first remote preset with vision: true and uses its endpoint.
   */
  private async tryRemoteVision(
    messages: Array<{ role: string; content: unknown }>,
    maxTokens: number,
    signal?: AbortSignal,
  ): Promise<string | null> {
    // Find a remote preset with vision support
    const visionPreset = ALL_PRESETS.find(
      (p) => p.remote && p.vision && p.baseUrl && p.apiKeyEnv,
    );
    if (!visionPreset) {
      log.info("No remote vision preset available for fallback");
      return null;
    }

    const apiKey = process.env[visionPreset.apiKeyEnv!];
    if (!apiKey) {
      log.warn(`Remote vision fallback: env var ${visionPreset.apiKeyEnv} not set`);
      return null;
    }

    try {
      const endpoint = `${visionPreset.baseUrl}/chat/completions`;
      const visionProxy = getProxyForUrl(endpoint, "llm");
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: visionPreset.remoteModelId,
          messages,
          stream: false,
          temperature: 0.3,
          max_tokens: maxTokens,
        }),
        signal: signal ?? AbortSignal.timeout(REMOTE_TIMEOUT_MS),
        ...(visionProxy ? { proxy: visionProxy } : {}),
      } as RequestInit);

      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        log.warn(
          `Remote vision error ${res.status} (${visionPreset.provider}): ${errText.slice(0, 200)}`,
        );
        return null;
      }

      const data = (await res.json()) as {
        choices?: Array<{
          message?: { content?: string };
          finish_reason?: string;
        }>;
      };

      const raw = data.choices?.[0]?.message?.content?.trim() ?? "";
      const cleaned = stripThinkingBlock(raw);
      if (!cleaned) {
        log.warn("Remote vision: empty response");
        return null;
      }

      log.info(
        `Remote vision: ${cleaned.length} chars via ${visionPreset.provider}/${visionPreset.remoteModelId}`,
      );
      return cleaned;
    } catch (err) {
      log.warn(`Remote vision failed: ${getErrorMessage(err)}`);
      return null;
    }
  }
}

/** Singleton instance. */
export const visionAgent = new VisionAgentClient();
