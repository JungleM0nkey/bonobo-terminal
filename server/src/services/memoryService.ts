/**
 * Memory Service -- MindBase client for semantic memory storage and retrieval.
 *
 * Stores conversation fragments, terminal observations, and user-requested
 * knowledge in MindBase for later semantic search.
 *
 * Degrades gracefully: all methods return empty results when MindBase is
 * unreachable rather than crashing the server.
 */

import { getErrorMessage } from "../utils/errorMessage.js";

export interface MemoryEntry {
  id?: string;
  content: string;
  metadata?: {
    source?: string; // "conversation", "terminal", "user-request"
    conversationId?: string;
    tags?: string[];
    timestamp?: string;
  };
}

export interface MemorySearchResult {
  id: string;
  content: string;
  score: number;
  metadata?: Record<string, unknown>;
}

class MemoryService {
  private baseUrl: string;
  private requestTimeout: number;

  constructor() {
    this.baseUrl = (
      process.env.MINDBASE_URL ?? "http://192.168.30.50:18003"
    ).replace(/\/+$/, "");
    this.requestTimeout = Number(process.env.MINDBASE_TIMEOUT_MS) || 5000;
  }

  /**
   * Save a memory entry. Returns the ID of the stored entry.
   */
  async save(entry: MemoryEntry): Promise<string> {
    const body = {
      content: entry.content,
      metadata: {
        source: entry.metadata?.source ?? "conversation",
        conversationId: entry.metadata?.conversationId,
        tags: entry.metadata?.tags ?? [],
        timestamp: entry.metadata?.timestamp ?? new Date().toISOString(),
      },
    };

    const res = await this.fetch("/memories", {
      method: "POST",
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(
        `MindBase save failed (${res.status}): ${text.slice(0, 200)}`
      );
    }

    const data = (await res.json()) as { id?: string };
    if (!data.id) {
      throw new Error("MindBase save returned no ID");
    }
    return data.id;
  }

  /**
   * Semantic search over stored memories.
   */
  async search(query: string, limit: number = 10): Promise<MemorySearchResult[]> {
    let res: Response;
    try {
      res = await this.fetch("/memories/search", {
        method: "POST",
        body: JSON.stringify({ query, limit }),
      });
    } catch (err) {
      console.error("MindBase search error:", getErrorMessage(err));
      return [];
    }

    if (!res.ok) {
      console.error(
        `MindBase search failed (${res.status}):`,
        await res.text().catch(() => "")
      );
      return [];
    }

    const data = (await res.json()) as {
      results?: Array<{
        id: string;
        content: string;
        score: number;
        metadata?: Record<string, unknown>;
      }>;
    };

    return (data.results ?? []).map((r) => ({
      id: r.id,
      content: r.content,
      score: r.score,
      metadata: r.metadata,
    }));
  }

  /**
   * Delete a memory by ID.
   */
  async delete(id: string): Promise<void> {
    const res = await this.fetch(`/memories/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });

    if (!res.ok && res.status !== 404) {
      const text = await res.text().catch(() => "");
      throw new Error(
        `MindBase delete failed (${res.status}): ${text.slice(0, 200)}`
      );
    }
  }

  /**
   * List the N most recent memory entries.
   */
  async listRecent(limit: number = 20): Promise<MemoryEntry[]> {
    let res: Response;
    try {
      res = await this.fetch(`/memories?limit=${limit}&sort=recent`);
    } catch (err) {
      console.error("MindBase listRecent error:", getErrorMessage(err));
      return [];
    }

    if (!res.ok) {
      console.error(
        `MindBase listRecent failed (${res.status}):`,
        await res.text().catch(() => "")
      );
      return [];
    }

    const data = (await res.json()) as {
      memories?: Array<{
        id: string;
        content: string;
        metadata?: Record<string, unknown>;
      }>;
    };

    return (data.memories ?? []).map((m) => ({
      id: m.id,
      content: m.content,
      metadata: m.metadata as MemoryEntry["metadata"],
    }));
  }

  /**
   * Check if MindBase is reachable and healthy.
   */
  async isAvailable(): Promise<boolean> {
    try {
      const res = await this.fetch("/health");
      return res.ok;
    } catch {
      return false;
    }
  }

  // ---- Internal helpers ----

  /** Construct full URL from relative path. */
  buildUrl(path: string): string {
    return `${this.baseUrl}${path}`;
  }

  /** Fetch with timeout and standard headers. Throws on network error. */
  private async fetch(
    path: string,
    init?: RequestInit
  ): Promise<Response> {
    const url = this.buildUrl(path);
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      this.requestTimeout
    );

    try {
      return await fetch(url, {
        ...init,
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          ...init?.headers,
        },
      });
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        throw new Error(
          `MindBase request timed out after ${this.requestTimeout}ms: ${path}`
        );
      }
      throw new Error(
        `MindBase unreachable at ${this.baseUrl}: ${getErrorMessage(err)}`
      );
    } finally {
      clearTimeout(timer);
    }
  }
}

export { MemoryService };
export const memoryService = new MemoryService();
