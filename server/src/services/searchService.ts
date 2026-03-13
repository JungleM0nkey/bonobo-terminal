/**
 * Search Service -- Meilisearch client for full-text search over scraped
 * web content and indexed documents.
 *
 * Uses the Meilisearch REST API directly via fetch (no npm dependency).
 * Degrades gracefully when Meilisearch is unreachable.
 */

import { getErrorMessage } from "../utils/errorMessage.js";

export interface SearchResult {
  id: string;
  url: string;
  title: string;
  content: string; // snippet / highlighted text
  score: number;
}

export interface IndexDocument {
  url: string;
  title: string;
  content: string;
}

const DEFAULT_INDEX = "web_content";

class SearchService {
  private baseUrl: string;
  private apiKey: string;
  private requestTimeout: number;

  constructor() {
    this.baseUrl = (
      process.env.MEILISEARCH_URL ?? "http://192.168.30.50:7700"
    ).replace(/\/+$/, "");
    this.apiKey = process.env.MEILISEARCH_KEY ?? "";
    this.requestTimeout =
      Number(process.env.MEILISEARCH_TIMEOUT_MS) || 5000;
  }

  /**
   * Full-text search across an index.
   */
  async search(
    query: string,
    index: string = DEFAULT_INDEX,
    limit: number = 10
  ): Promise<SearchResult[]> {
    let res: Response;
    try {
      res = await this.fetch(
        `/indexes/${encodeURIComponent(index)}/search`,
        {
          method: "POST",
          body: JSON.stringify({
            q: query,
            limit,
            attributesToHighlight: ["content", "title"],
            highlightPreTag: "",
            highlightPostTag: "",
          }),
        }
      );
    } catch (err) {
      console.error("Meilisearch search error:", getErrorMessage(err));
      return [];
    }

    if (!res.ok) {
      console.error(
        `Meilisearch search failed (${res.status}):`,
        await res.text().catch(() => "")
      );
      return [];
    }

    const data = (await res.json()) as {
      hits?: Array<{
        id?: string;
        url?: string;
        title?: string;
        content?: string;
        _formatted?: {
          content?: string;
          title?: string;
        };
        _rankingScore?: number;
      }>;
    };

    return (data.hits ?? []).map((hit, i) => ({
      id: String(hit.id ?? i),
      url: hit.url ?? "",
      title: hit._formatted?.title ?? hit.title ?? "",
      content: hit._formatted?.content ?? hit.content ?? "",
      score: hit._rankingScore ?? 1 - i * 0.01,
    }));
  }

  /**
   * Index a single document. Returns the Meilisearch task UID as a string.
   *
   * Meilisearch indexing is asynchronous -- the returned UID can be used
   * to poll task status if needed, but for our use case fire-and-forget
   * is acceptable.
   */
  async index(
    document: IndexDocument,
    indexName: string = DEFAULT_INDEX
  ): Promise<string> {
    const doc = {
      id: this.generateId(document.url),
      url: document.url,
      title: document.title,
      content: document.content,
      indexedAt: new Date().toISOString(),
    };

    const res = await this.fetch(
      `/indexes/${encodeURIComponent(indexName)}/documents`,
      {
        method: "POST",
        body: JSON.stringify([doc]),
      }
    );

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(
        `Meilisearch index failed (${res.status}): ${text.slice(0, 200)}`
      );
    }

    const data = (await res.json()) as { taskUid?: number };
    return String(data.taskUid ?? doc.id);
  }

  /**
   * Check if Meilisearch is reachable and healthy.
   */
  async isAvailable(): Promise<boolean> {
    try {
      const res = await this.fetch("/health");
      if (!res.ok) return false;
      const data = (await res.json()) as { status?: string };
      return data.status === "available";
    } catch {
      return false;
    }
  }

  // ---- Internal helpers ----

  /** Construct full URL from relative path. */
  buildUrl(path: string): string {
    return `${this.baseUrl}${path}`;
  }

  /** Build the authorization headers. */
  buildHeaders(): Record<string, string> {
    return {
      "Content-Type": "application/json",
      Accept: "application/json",
      Authorization: `Bearer ${this.apiKey}`,
    };
  }

  /**
   * Generate a deterministic document ID from a URL.
   * Uses a simple hash to avoid duplicates when re-indexing the same page.
   */
  private generateId(url: string): string {
    let hash = 0;
    for (let i = 0; i < url.length; i++) {
      hash = ((hash << 5) - hash + url.charCodeAt(i)) | 0;
    }
    return `doc_${Math.abs(hash).toString(36)}`;
  }

  /** Fetch with timeout, auth header, and standard content type. */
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
          ...this.buildHeaders(),
          ...init?.headers,
        },
      });
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        throw new Error(
          `Meilisearch request timed out after ${this.requestTimeout}ms: ${path}`
        );
      }
      throw new Error(
        `Meilisearch unreachable at ${this.baseUrl}: ${getErrorMessage(err)}`
      );
    } finally {
      clearTimeout(timer);
    }
  }
}

export { SearchService };
export const searchService = new SearchService();
