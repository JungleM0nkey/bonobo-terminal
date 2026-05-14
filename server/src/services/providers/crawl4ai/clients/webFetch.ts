import type { WebFetchClient, WebFetchResult } from "../../../capabilities/contracts.js";
import { providerFetch } from "../../_shared/fetchUtil.js";
import type { ServiceHandle } from "../../types.js";

const REQUEST_TIMEOUT_MS = 30_000;

interface MdResponse {
  markdown?: string;
  html?: string;
  title?: string;
  meta?: Record<string, unknown>;
  url?: string;
}

interface CrawlPage {
  url?: string;
  markdown?: string;
  html?: string;
  title?: string;
  meta?: Record<string, unknown>;
}

interface CrawlResponse {
  pages?: CrawlPage[];
}

/**
 * WebFetchClient backed by Crawl4AI's REST API.
 *
 * `fetch` POSTs to `/md` with `{url, only_text: false}` and normalises the
 * response into a WebFetchResult. Crawl4AI's response shape varies across
 * versions: some builds return `{markdown}`, others wrap it under
 * `{result: {markdown}}`, others omit `markdown` entirely on extraction
 * failure. We defensively pull from `data.markdown` and fall back to "" so
 * downstream consumers always get a string.
 *
 * `crawl` POSTs to `/crawl` with `{url, max_depth, max_pages}` and returns
 * one WebFetchResult per page. When the response has no `pages` array (or
 * is `{}`), we return `[]` — same contract as a successful empty crawl.
 *
 * `html`, `title`, and `metadata` are only attached to a result when the
 * response actually provided them; we don't fabricate placeholders.
 */
export function crawl4aiWebFetchClient(handle: ServiceHandle): WebFetchClient {
  return {
    async fetch(url: string, options?: { timeoutMs?: number }): Promise<WebFetchResult> {
      const data = await providerFetch<MdResponse>(
        handle,
        "/md",
        {
          method: "POST",
          body: JSON.stringify({ url, only_text: false }),
        },
        { timeoutMs: options?.timeoutMs ?? REQUEST_TIMEOUT_MS },
      );
      return toResult(url, data);
    },

    async crawl(
      startUrl: string,
      options: { depth: number; maxPages: number },
    ): Promise<WebFetchResult[]> {
      const data = await providerFetch<CrawlResponse>(
        handle,
        "/crawl",
        {
          method: "POST",
          body: JSON.stringify({
            url: startUrl,
            max_depth: options.depth,
            max_pages: options.maxPages,
          }),
        },
        { timeoutMs: REQUEST_TIMEOUT_MS },
      );
      const pages = Array.isArray(data?.pages) ? data.pages : [];
      return pages.map((page) => toResult(page.url ?? startUrl, page));
    },
  };
}

function toResult(fallbackUrl: string, payload: MdResponse | CrawlPage): WebFetchResult {
  const out: WebFetchResult = {
    url: typeof payload.url === "string" && payload.url.length > 0 ? payload.url : fallbackUrl,
    markdown: typeof payload.markdown === "string" ? payload.markdown : "",
  };
  if (typeof payload.html === "string") out.html = payload.html;
  if (typeof payload.title === "string") out.title = payload.title;
  if (payload.meta && typeof payload.meta === "object") out.metadata = payload.meta;
  return out;
}
