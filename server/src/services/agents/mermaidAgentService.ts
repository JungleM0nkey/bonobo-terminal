// TODO(b2-or-later): unused after generate_diagram tool removal (B1, 2026-04-17).
// Delete this file and any related tests if no consumer reappears.

/**
 * mermaidAgentService.ts — Sub-agent for generating valid Mermaid diagrams.
 *
 * Local models consistently produce malformed Mermaid syntax (missing newlines,
 * broken labels, invalid node IDs). This service delegates diagram generation
 * to a remote model (Synthetic API) that handles structured output reliably.
 *
 * Fallback chain:
 * 1. Synthetic API (remote model — e.g. Qwen3.5-397B or Qwen3-Coder)
 * 2. melmbox Ollama (qwen3:8b)
 * 3. null (caller falls back to the main model's attempt)
 */

import { RemoteServiceClient } from "../../utils/RemoteServiceClient.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { stripThinkingBlock } from "../../utils/stripThinking.js";
import { createLogger } from "../../utils/logger.js";
import { ALL_PRESETS } from "../../config/modelPresets.js";
import { getProxyForUrl } from "../../config/proxyConfig.js";
import { MELMBOX_HOST } from "../../config/networkRegistry.js";

const log = createLogger("mermaid-agent");

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

const MELMBOX_OLLAMA_URL =
  process.env.MERMAID_AGENT_MELMBOX_URL ?? `http://${MELMBOX_HOST}:11434`;
const MELMBOX_MODEL =
  process.env.MERMAID_AGENT_MELMBOX_MODEL ?? "qwen3:8b-q4_K_M";

/** Timeout for remote API requests (generous for large models). */
const REMOTE_TIMEOUT_MS = 45_000;
/** Timeout for melmbox Ollama requests. */
const OLLAMA_TIMEOUT_MS = 60_000;

// ---------------------------------------------------------------------------
// System prompt
// ---------------------------------------------------------------------------

const SYSTEM_PROMPT = `You are a Mermaid diagram expert. Given a description, return ONLY valid Mermaid diagram code.

RULES:
- Return raw Mermaid code only. No markdown fences, no explanation, no commentary.
- Use the diagram type that best fits the description (flowchart, sequenceDiagram, graph, classDiagram, stateDiagram, erDiagram, gantt, pie, mindmap, timeline, etc.).
- Sanitize all labels: no unescaped quotes, brackets, or special characters that break Mermaid parsing.
- Use double-quoted strings for labels containing spaces or special characters.
- Each statement on its own line. Never concatenate diagram type and first node on the same line.
- For flowchart/graph: use valid node IDs (alphanumeric + underscore only), connect with -->, --->, -.->, etc.
- Keep diagrams readable: use subgraphs for grouping when there are 6+ nodes.
- Use proper indentation (4 spaces) inside subgraphs.
- Never use emojis or unicode symbols in node labels.

VALID EXAMPLE:
flowchart TD
    A["Web Browser"] --> B["Load Balancer"]
    B --> C["App Server 1"]
    B --> D["App Server 2"]
    C --> E["Database"]
    D --> E`;

// ---------------------------------------------------------------------------
// Response types
// ---------------------------------------------------------------------------

interface ChatResponse {
  choices?: Array<{
    message?: { content?: string };
    finish_reason?: string;
  }>;
}

export interface MermaidResult {
  /** The validated Mermaid diagram code (no fences). */
  diagram: string;
  /** Which model produced it. */
  model: string;
  /** Which provider was used. */
  provider: string;
}

// ---------------------------------------------------------------------------
// Mermaid agent client
// ---------------------------------------------------------------------------

class MermaidAgentClient extends RemoteServiceClient {
  constructor() {
    super({
      name: "MermaidAgent",
      baseUrl: MELMBOX_OLLAMA_URL,
      timeoutMs: OLLAMA_TIMEOUT_MS,
    });
  }

  /**
   * Generate a Mermaid diagram from a natural language description.
   *
   * @param description What the diagram should show
   * @param diagramType Optional hint (flowchart, sequence, class, etc.)
   * @param signal Optional AbortSignal for cancellation
   * @returns MermaidResult or null if all endpoints fail
   */
  async generateDiagram(
    description: string,
    diagramType?: string,
    signal?: AbortSignal,
  ): Promise<MermaidResult | null> {
    // Build the user prompt
    const typeHint = diagramType ? `\nDiagram type: ${diagramType}` : "";
    const userPrompt = `${description}${typeHint}`;

    // Try Synthetic API first (best at structured output)
    const remoteResult = await this.tryRemote(userPrompt, signal);
    if (remoteResult) return remoteResult;

    // Fall back to melmbox Ollama
    const ollamaResult = await this.tryOllama(userPrompt, signal);
    if (ollamaResult) return ollamaResult;

    log.warn("All mermaid agent endpoints failed");
    return null;
  }

  /**
   * Try diagram generation via a remote API (Synthetic or DeepInfra).
   * Picks the first available remote preset.
   */
  private async tryRemote(
    userPrompt: string,
    signal?: AbortSignal,
  ): Promise<MermaidResult | null> {
    // Find a suitable remote preset — prefer coding models, then general
    const preset = ALL_PRESETS.find(
      (p) => p.remote && p.baseUrl && p.apiKeyEnv && /coder/i.test(p.id),
    ) ?? ALL_PRESETS.find(
      (p) => p.remote && p.baseUrl && p.apiKeyEnv,
    );

    if (!preset) {
      log.info("No remote preset available for mermaid agent");
      return null;
    }

    const apiKey = process.env[preset.apiKeyEnv!];
    if (!apiKey) {
      log.warn(`Mermaid agent: env var ${preset.apiKeyEnv} not set`);
      return null;
    }

    try {
      const endpoint = `${preset.baseUrl}/chat/completions`;
      const proxy = getProxyForUrl(endpoint, "llm");

      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: preset.remoteModelId,
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            { role: "user", content: userPrompt },
          ],
          stream: false,
          temperature: 0.1,
          max_tokens: 2048,
        }),
        signal: signal ?? AbortSignal.timeout(REMOTE_TIMEOUT_MS),
        ...(proxy ? { proxy } : {}),
      } as RequestInit);

      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        log.warn(`Remote mermaid error ${res.status} (${preset.provider}): ${errText.slice(0, 200)}`);
        return null;
      }

      const data = (await res.json()) as ChatResponse;
      const raw = data.choices?.[0]?.message?.content?.trim() ?? "";
      const cleaned = this.cleanMermaidOutput(raw);

      if (!cleaned) {
        log.warn("Remote mermaid: empty response");
        return null;
      }

      log.info(`Remote mermaid: ${cleaned.length} chars via ${preset.provider}/${preset.remoteModelId}`);
      return {
        diagram: cleaned,
        model: preset.remoteModelId ?? preset.id,
        provider: preset.provider ?? "remote",
      };
    } catch (err) {
      log.warn(`Remote mermaid failed: ${getErrorMessage(err)}`);
      return null;
    }
  }

  /**
   * Try diagram generation via melmbox Ollama.
   * Uses this.fetch() from RemoteServiceClient for proper timeout, proxy,
   * and signal combination (matching visionAgent.ts pattern).
   */
  private async tryOllama(
    userPrompt: string,
    signal?: AbortSignal,
  ): Promise<MermaidResult | null> {
    // Quick availability check
    if (!(await this.isAvailable("/api/tags"))) {
      log.info(`Ollama not reachable at ${MELMBOX_OLLAMA_URL}`);
      return null;
    }

    try {
      const res = await this.fetch(
        "/v1/chat/completions",
        {
          method: "POST",
          body: JSON.stringify({
            model: MELMBOX_MODEL,
            messages: [
              { role: "system", content: SYSTEM_PROMPT },
              { role: "user", content: userPrompt },
            ],
            stream: false,
            temperature: 0.1,
            max_tokens: 2048,
          }),
          signal,
        },
        OLLAMA_TIMEOUT_MS,
      );

      if (!res.ok) {
        const errText = await this.errorText(res);
        log.warn(`Ollama mermaid error ${res.status}: ${errText}`);
        return null;
      }

      const data = (await res.json()) as ChatResponse;
      const raw = data.choices?.[0]?.message?.content?.trim() ?? "";
      const cleaned = this.cleanMermaidOutput(raw);

      if (!cleaned) {
        log.warn("Ollama mermaid: empty response");
        return null;
      }

      log.info(`Ollama mermaid: ${cleaned.length} chars via ${MELMBOX_MODEL}`);
      return {
        diagram: cleaned,
        model: MELMBOX_MODEL,
        provider: "melmbox-ollama",
      };
    } catch (err) {
      log.warn(`Ollama mermaid failed: ${getErrorMessage(err)}`);
      return null;
    }
  }

  /**
   * Strip code fences, thinking blocks, and trailing explanation from
   * the model's response to extract clean Mermaid code.
   */
  private cleanMermaidOutput(raw: string): string {
    let cleaned = stripThinkingBlock(raw);

    // Extract content from fenced code block if present (handles preamble text + fences)
    const fenceMatch = cleaned.match(/```(?:mermaid)?\s*\n([\s\S]*?)```/i);
    if (fenceMatch) {
      cleaned = fenceMatch[1];
    } else {
      // Fallback: strip leading/trailing fences if they are at the boundaries
      cleaned = cleaned.replace(/^```(?:mermaid)?\s*\n?/i, "").replace(/\n?```\s*$/, "");
    }

    // Remove any trailing prose after the diagram (common with smaller models)
    // Mermaid diagrams end with node/edge definitions or style lines — cut at
    // the first blank-line-followed-by-prose pattern.
    const lines = cleaned.split("\n");
    const diagramLines: string[] = [];
    let blankRun = 0;
    for (const line of lines) {
      if (line.trim() === "") {
        blankRun++;
        if (blankRun >= 2) break; // Two consecutive blank lines = end of diagram
        diagramLines.push(line);
        continue;
      }
      blankRun = 0;
      // Stop at obvious prose lines that aren't Mermaid syntax
      if (/^(?:This|The|Note|Here|I |In |For )/i.test(line.trim()) && !/^(?:subgraph|style|class|click|linkStyle)/i.test(line.trim())) {
        break;
      }
      diagramLines.push(line);
    }

    // Trim trailing blank lines
    while (diagramLines.length > 0 && diagramLines[diagramLines.length - 1].trim() === "") {
      diagramLines.pop();
    }

    return diagramLines.join("\n").trim();
  }
}

// ---------------------------------------------------------------------------
// Singleton + public API
// ---------------------------------------------------------------------------

export const mermaidAgent = new MermaidAgentClient();
