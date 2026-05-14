/**
 * visionAgent.ts — Sub-agent service for image analysis via vision-capable models.
 *
 * Thin facade over the capability resolver: delegates to the bound "vision"
 * capability client. When unbound or the client throws, returns null and lets
 * the caller surface the user-facing error.
 *
 * The resolver is installed by `bootstrap/initCapabilities.ts` after the
 * subsystem comes up; before that (or when capabilities are disabled),
 * `analyzeImage` returns null.
 */

import { getErrorMessage } from "../../utils/errorMessage.js";
import { createLogger } from "../../utils/logger.js";
import type { Resolver } from "../capabilities/resolver.js";

const log = createLogger("vision-agent");

export interface VisionAgent {
  analyzeImage(
    imagePath: string,
    prompt: string,
    maxTokens?: number,
    signal?: AbortSignal,
  ): Promise<string | null>;
}

let resolverInstance: Resolver | null = null;

/** Install (or clear) the capability resolver. Called from bootstrap once the
 *  capability subsystem is initialized. Tests use this to inject a fixture. */
export function setVisionResolver(r: Resolver | null): void {
  resolverInstance = r;
}

export const visionAgent: VisionAgent = {
  async analyzeImage(
    imagePath: string,
    prompt: string,
    maxTokens: number = 1024,
    signal?: AbortSignal,
  ): Promise<string | null> {
    const client = resolverInstance?.tryGetClient("vision");
    if (!client) return null;
    try {
      return await client.analyze({ imagePath, prompt, maxTokens }, signal);
    } catch (err) {
      log.warn(`Vision analyze failed: ${getErrorMessage(err)}`);
      return null;
    }
  },
};
