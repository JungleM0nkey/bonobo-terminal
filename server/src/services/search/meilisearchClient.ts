/**
 * Search Service -- Meilisearch client for full-text search over scraped
 * web content and indexed documents.
 *
 * Uses the Meilisearch REST API directly via fetch (no npm dependency).
 * Degrades gracefully when Meilisearch is unreachable.
 */

import { RemoteServiceClient } from "../../utils/RemoteServiceClient.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { createLogger } from "../../utils/logger.js";
import { resolveCapabilityBaseUrl } from "../capabilities/resolveUrl.js";

const log = createLogger("search");

function defaultBaseUrl(): string {
  // Precedence: explicit env var → bound `search-index` capability → empty
  // (RemoteServiceClient.isAvailable() returns false, consumers degrade).
  return process.env.MEILISEARCH_URL ?? resolveCapabilityBaseUrl("search-index") ?? "";
}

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

class SearchService extends RemoteServiceClient {
  constructor() {
    const apiKey = process.env.MEILISEARCH_KEY ?? "";
    super({
      name: "Meilisearch",
      baseUrl: defaultBaseUrl(),
      timeoutMs: Number(process.env.MEILISEARCH_TIMEOUT_MS) || 5000,
      defaultHeaders: {
        Authorization: `Bearer ${apiKey}`,
      },
    });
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
      log.error(`Meilisearch search error: ${getErrorMessage(err)}`);
      return [];
    }

    if (!res.ok) {
      log.error(
        `Meilisearch search failed (${res.status}): ${await this.errorText(res)}`,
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
      const text = await this.errorText(res);
      throw new Error(
        `Meilisearch index failed (${res.status}): ${text}`
      );
    }

    const data = (await res.json()) as { taskUid?: number };
    return String(data.taskUid ?? doc.id);
  }

  /**
   * Check if Meilisearch is reachable and healthy.
   */
  override async isAvailable(): Promise<boolean> {
    try {
      const res = await this.fetch("/health");
      if (!res.ok) return false;
      const data = (await res.json()) as { status?: string };
      return data.status === "available";
    } catch {
      return false;
    }
  }

  /**
   * Generate a deterministic document ID from a URL.
   */
  private generateId(url: string): string {
    let hash = 0;
    for (let i = 0; i < url.length; i++) {
      hash = ((hash << 5) - hash + url.charCodeAt(i)) | 0;
    }
    return `doc_${Math.abs(hash).toString(36)}`;
  }
}

export { SearchService };

/**
 * Lazy singleton accessor. The underlying `SearchService` captures its
 * `baseUrl` at construction (via `RemoteServiceClient`), so we defer the
 * first instantiation until after `initCapabilities()` has populated the
 * capability runtime. If the resolved URL changes between calls
 * (env mutated, binding flipped) we rebuild.
 */
let _instance: SearchService | null = null;
let _instanceUrl = "";
export function getSearchService(): SearchService {
  const target = defaultBaseUrl();
  if (!_instance || _instanceUrl !== target) {
    _instance = new SearchService();
    _instanceUrl = target;
  }
  return _instance;
}

/**
 * @deprecated Use `getSearchService()` so the client picks up bound
 * capabilities after `initCapabilities()` runs. Direct access keeps
 * working but freezes the URL at module-load time.
 */
export const searchService = new Proxy({} as SearchService, {
  get(_t, prop) {
    const svc = getSearchService();
    const value = (svc as unknown as Record<PropertyKey, unknown>)[prop as PropertyKey];
    return typeof value === "function" ? (value as Function).bind(svc) : value;
  },
});
