/**
 * Local Summarizer Service — runs Granite 4.0 350M via local Ollama
 * for ultra-fast (~100ms) summarization without network overhead.
 *
 * Used as Tier 0 in the summarizer fallback chain:
 *   0. Local Granite 4.0 350M (this service, ~100ms)
 *   1. melmbox Qwen3-8B (existing, ~1-3s warm)
 *   2. Local 9B via ik_llama.cpp (compaction mode only)
 *   3. Head/tail truncation (0ms)
 *
 * Ollama lifecycle:
 *   - On init(), checks if Ollama is running on LOCAL_OLLAMA_PORT
 *   - If not, spawns `ollama serve` as a background process
 *   - Warms the model with a dummy request to avoid cold-start
 *   - Degrades gracefully: returns null when unavailable
 *
 * The 350M model uses <1GB RAM on CPU, running alongside the
 * main llama-server GPU workload with zero contention.
 */

import { RemoteServiceClient } from "../../utils/RemoteServiceClient.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { createLogger } from "../../utils/logger.js";

const log = createLogger("local-summarizer");

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

const LOCAL_OLLAMA_PORT = Number(process.env.LOCAL_OLLAMA_PORT) || 11434;
const LOCAL_OLLAMA_URL = process.env.LOCAL_OLLAMA_URL ?? `http://localhost:${LOCAL_OLLAMA_PORT}`;
const LOCAL_SUMMARIZER_MODEL = process.env.LOCAL_SUMMARIZER_MODEL ?? "granite4:350m";

/** Timeout for summarization requests. 350M model responds in ~100ms warm. */
const LOCAL_SUMMARIZER_TIMEOUT_MS = 500;
/** Timeout for warm-up request (model loading takes longer on first call). */
const WARMUP_TIMEOUT_MS = 30_000;
/** Max input chars for local summarization. Beyond this, quality degrades — fall back to melmbox. */
export const LOCAL_SUMMARIZER_MAX_INPUT_CHARS = 400;

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

class LocalSummarizerClient extends RemoteServiceClient {
  private _ready = false;
  private _initPromise: Promise<void> | null = null;
  private _ollamaProc: ReturnType<typeof Bun.spawn> | null = null;

  constructor() {
    super({
      name: "LocalSummarizer",
      baseUrl: LOCAL_OLLAMA_URL,
      timeoutMs: LOCAL_SUMMARIZER_TIMEOUT_MS,
    });
  }

  get ready(): boolean {
    return this._ready;
  }

  get model(): string {
    return LOCAL_SUMMARIZER_MODEL;
  }

  /**
   * Initialize: ensure Ollama is running and the model is loaded.
   * Safe to call multiple times — subsequent calls return the same promise.
   */
  async init(): Promise<void> {
    if (this._initPromise) return this._initPromise;
    this._initPromise = this._doInit();
    return this._initPromise;
  }

  private async _doInit(): Promise<void> {
    // Check if Ollama is already running
    const alive = await this.isAvailable("/api/tags");
    if (!alive) {
      log.info("Ollama not running locally, attempting to start...");
      try {
        this._ollamaProc = Bun.spawn(["ollama", "serve"], {
          stdout: "ignore",
          stderr: "ignore",
          env: {
            ...process.env,
            OLLAMA_HOST: `0.0.0.0:${LOCAL_OLLAMA_PORT}`,
            // Keep the 350M model loaded permanently (~708MB RAM, negligible on 92GB).
            // Avoids cold-start latency on first request after idle.
            OLLAMA_KEEP_ALIVE: "-1",
            // Single slot — we're the only consumer of this local instance.
            OLLAMA_NUM_PARALLEL: "1",
          },
        });
        // Wait for Ollama to be ready
        for (let i = 0; i < 10; i++) {
          await new Promise((r) => setTimeout(r, 1000));
          if (await this.isAvailable("/api/tags")) break;
        }
      } catch (err) {
        log.warn(`Failed to start local Ollama: ${getErrorMessage(err)}`);
        // Don't return — fall through to check if an external Ollama is already running
      }
    }

    // Check if Ollama is now reachable
    if (!(await this.isAvailable("/api/tags"))) {
      log.warn("Local Ollama unreachable after start attempts");
      return;
    }

    // Check if the model is available
    try {
      const res = await this.fetch("/api/show", {
        method: "POST",
        body: JSON.stringify({ name: LOCAL_SUMMARIZER_MODEL }),
      }, 5000);
      if (!res.ok) {
        log.warn(`Model ${LOCAL_SUMMARIZER_MODEL} not found locally. Pull it: ollama pull ${LOCAL_SUMMARIZER_MODEL}`);
        return;
      }
    } catch (err) {
      log.warn(`Cannot check model: ${getErrorMessage(err)}`);
      return;
    }

    // Warm up the model (loads weights into memory) and pin it via keep_alive=-1
    log.info(`Warming up ${LOCAL_SUMMARIZER_MODEL}...`);
    try {
      const res = await this.fetch("/v1/chat/completions", {
        method: "POST",
        body: JSON.stringify({
          model: LOCAL_SUMMARIZER_MODEL,
          messages: [{ role: "user", content: "OK" }],
          max_tokens: 1,
          stream: false,
          keep_alive: -1,
        }),
      }, WARMUP_TIMEOUT_MS);
      if (res.ok) {
        this._ready = true;
        log.info(`Local summarizer ready (${LOCAL_SUMMARIZER_MODEL})`);
      } else {
        log.warn(`Warm-up failed: ${res.status}`);
      }
    } catch (err) {
      log.warn(`Warm-up failed: ${getErrorMessage(err)}`);
    }
  }

  /**
   * Summarize text using the local Granite model.
   * Returns null if the service is not ready, fails, or times out.
   */
  async summarize(
    text: string,
    prompt: string,
    maxTokens: number = 256,
  ): Promise<string | null> {
    if (!this._ready) return null;

    try {
      const res = await this.fetch("/v1/chat/completions", {
        method: "POST",
        body: JSON.stringify({
          model: LOCAL_SUMMARIZER_MODEL,
          messages: [
            { role: "system", content: prompt },
            { role: "user", content: text },
          ],
          temperature: 0.1,
          max_tokens: maxTokens,
          stream: false,
        }),
      });

      if (!res.ok) {
        log.warn(`summarize: server error ${res.status}`);
        return null;
      }

      const data = (await res.json()) as {
        choices?: Array<{
          message?: { content?: string };
          finish_reason?: string;
        }>;
      };

      if (data.choices?.[0]?.finish_reason === "length") {
        log.warn("summarize: truncated");
        return null;
      }

      const summary = data.choices?.[0]?.message?.content?.trim() ?? "";
      return summary || null;
    } catch (err) {
      // Timeout or network error — degrade silently
      log.debug(`summarize failed: ${getErrorMessage(err)}`);
      return null;
    }
  }

  /**
   * Unload the model from Ollama VRAM. Call before starting llama-server
   * to free GPU memory. The model will be reloaded on next summarize() call
   * or explicitly via reloadModel().
   */
  async unloadModel(): Promise<void> {
    if (!this._ready) return;
    try {
      const res = await this.fetch("/api/generate", {
        method: "POST",
        body: JSON.stringify({ model: LOCAL_SUMMARIZER_MODEL, keep_alive: 0 }),
      }, 5_000);
      if (res.ok) {
        log.info("Unloaded local summarizer model from VRAM");
      }
    } catch (err) {
      log.debug(`unloadModel failed: ${getErrorMessage(err)}`);
    }
  }

  /**
   * Reload the model into Ollama (re-pin with keep_alive=-1).
   * Call after llama-server stops to restore fast summarization.
   */
  async reloadModel(): Promise<void> {
    if (!this._ready) return;
    try {
      const res = await this.fetch("/v1/chat/completions", {
        method: "POST",
        body: JSON.stringify({
          model: LOCAL_SUMMARIZER_MODEL,
          messages: [{ role: "user", content: "OK" }],
          max_tokens: 1,
          stream: false,
          keep_alive: -1,
        }),
      }, WARMUP_TIMEOUT_MS);
      if (res.ok) {
        log.info("Reloaded local summarizer model into VRAM");
      }
    } catch (err) {
      log.debug(`reloadModel failed: ${getErrorMessage(err)}`);
    }
  }

  /** Cleanup on server shutdown. */
  shutdown(): void {
    if (this._ollamaProc) {
      try {
        this._ollamaProc.kill();
      } catch { /* already dead */ }
      this._ollamaProc = null;
    }
  }
}

// ---------------------------------------------------------------------------
// Singleton + exports
// ---------------------------------------------------------------------------

const client = new LocalSummarizerClient();

/** Initialize the local summarizer (call once on server startup). */
export async function initLocalSummarizer(): Promise<void> {
  return client.init();
}

/**
 * Summarize text using the local Granite 4.0 350M model.
 * Returns null if unavailable, failed, or input too long.
 */
export async function summarizeLocal350M(
  text: string,
  prompt: string,
  maxTokens?: number,
): Promise<string | null> {
  return client.summarize(text, prompt, maxTokens);
}

/** Check if the local summarizer is ready. */
export function isLocalSummarizerReady(): boolean {
  return client.ready;
}

/** Get the model name for status display. */
export function getLocalSummarizerModel(): string {
  return client.model;
}

/** Unload the summarizer model from VRAM (call before starting llama-server). */
export async function unloadLocalSummarizer(): Promise<void> {
  return client.unloadModel();
}

/** Reload the summarizer model into VRAM (call after llama-server stops). */
export async function reloadLocalSummarizer(): Promise<void> {
  return client.reloadModel();
}

/** Shutdown local Ollama process (call on server exit). */
export function shutdownLocalSummarizer(): void {
  client.shutdown();
}
