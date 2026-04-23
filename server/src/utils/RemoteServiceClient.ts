/**
 * RemoteServiceClient — shared base class for HTTP clients that talk to
 * external services (Qdrant, Meilisearch, Ollama, etc.).
 *
 * Consolidates the repeated fetch-with-timeout, URL normalization,
 * health-probe, and error-handling patterns that were duplicated across
 * memoryService, meilisearchClient, embeddingService, and summarizerService.
 */

import { getErrorMessage } from "./errorMessage.js";
import { getProxyForUrl } from "../config/proxyConfig.js";

export interface RemoteServiceClientConfig {
  /** Human-readable service name for error messages (e.g. "Qdrant"). */
  name: string;
  /** Base URL (trailing slashes are stripped automatically). */
  baseUrl: string;
  /** Request timeout in milliseconds. */
  timeoutMs: number;
  /** Extra default headers merged into every request. */
  defaultHeaders?: Record<string, string>;
}

export class RemoteServiceClient {
  readonly name: string;
  protected readonly baseUrl: string;
  protected readonly timeoutMs: number;
  private readonly defaultHeaders: Record<string, string>;

  constructor(config: RemoteServiceClientConfig) {
    this.name = config.name;
    this.baseUrl = config.baseUrl.replace(/\/+$/, "");
    this.timeoutMs = config.timeoutMs;
    this.defaultHeaders = {
      "Content-Type": "application/json",
      Accept: "application/json",
      ...config.defaultHeaders,
    };
  }

  /** Construct full URL from a relative path. */
  buildUrl(path: string): string {
    return `${this.baseUrl}${path}`;
  }

  /**
   * Fetch with timeout and standard headers.
   * Throws a descriptive error on timeout or network failure.
   */
  protected async fetch(
    path: string,
    init?: RequestInit,
    timeoutOverrideMs?: number,
  ): Promise<Response> {
    const url = this.buildUrl(path);
    const controller = new AbortController();
    const timeout = timeoutOverrideMs ?? this.timeoutMs;
    const timer = setTimeout(() => controller.abort(), timeout);

    try {
      const proxy = getProxyForUrl(url);
      // Combine internal timeout with any caller-provided signal (e.g. round abort)
      const signals = [controller.signal];
      if (init?.signal) signals.push(init.signal as AbortSignal);
      const signal = signals.length === 1 ? signals[0] : AbortSignal.any(signals);

      return await fetch(url, {
        ...init,
        signal,
        headers: {
          ...this.defaultHeaders,
          ...init?.headers,
        },
        ...(proxy ? { proxy } : {}),
      } as RequestInit);
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        throw new Error(
          `${this.name} request timed out after ${timeout}ms: ${path}`,
        );
      }
      throw new Error(
        `${this.name} unreachable at ${this.baseUrl}: ${getErrorMessage(err)}`,
      );
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Check if the service is reachable by hitting a health endpoint.
   * Returns false on any failure (network, timeout, non-200 status).
   */
  async isAvailable(healthPath = "/health"): Promise<boolean> {
    try {
      const res = await this.fetch(healthPath, undefined, 2000);
      return res.ok;
    } catch {
      return false;
    }
  }

  /**
   * Read error text from a failed response, truncated for safety.
   * Useful in throw-on-error patterns.
   */
  protected async errorText(res: Response, maxLen = 200): Promise<string> {
    const text = await res.text().catch(() => "");
    return text.slice(0, maxLen);
  }
}
