import { Hono } from "hono";
import { createLogger } from "../utils/logger.js";

const log = createLogger("huggingface");
const hfRoutes = new Hono();

const cache = new Map<string, { data: unknown; expiry: number }>();
const CACHE_TTL_MS = 5 * 60 * 1000;

function getCached(key: string): unknown | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiry) {
    cache.delete(key);
    return null;
  }
  return entry.data;
}

function setCache(key: string, data: unknown): void {
  cache.set(key, { data, expiry: Date.now() + CACHE_TTL_MS });
}

hfRoutes.get("/search", async (c) => {
  const search = c.req.query("search") ?? "";
  const filter = c.req.query("filter") ?? "gguf";
  const sort = c.req.query("sort") ?? "downloads";
  const direction = c.req.query("direction") ?? "-1";
  const limit = Math.min(parseInt(c.req.query("limit") ?? "20"), 100);

  const cacheKey = `search:${search}:${filter}:${sort}:${direction}:${limit}`;
  const cached = getCached(cacheKey);
  if (cached) return c.json(cached);

  try {
    const params = new URLSearchParams({
      search: search || "Qwen",
      filter,
      sort,
      direction,
      limit: String(limit),
    });
    const url = `https://huggingface.co/api/models?${params}`;
    const res = await fetch(url, {
      headers: { "User-Agent": "bonobo-terminal/1.0" },
    });
    if (!res.ok) {
      return c.json({ error: `HF API error: ${res.status}` }, res.status as any);
    }
    const data = (await res.json()) as Record<string, unknown>[];

    const models = data.map((m) => ({
      id: m.id,
      author: m.author,
      downloads: m.downloads,
      likes: m.likes,
      tags: (m.tags ?? []) as string[],
      pipelineTag: m.pipeline_tag,
      updatedAt: m.lastModified,
      gated: m.gated,
    }));

    setCache(cacheKey, models);
    return c.json(models);
  } catch (err) {
    log.error(`Search failed: ${err}`);
    return c.json({ error: "Search failed" }, 500);
  }
});

hfRoutes.get("/models/:id", async (c) => {
  const modelId = c.req.param("id");
  const cacheKey = `model:${modelId}`;
  const cached = getCached(cacheKey);
  if (cached) return c.json(cached);

  try {
    const url = `https://huggingface.co/api/models/${modelId}?blobs=false`;
    const res = await fetch(url, {
      headers: { "User-Agent": "bonobo-terminal/1.0" },
    });
    if (!res.ok) {
      return c.json({ error: `HF API error: ${res.status}` }, res.status as any);
    }
    const data = await res.json() as {
      id: string;
      author: string;
      downloads: number;
      likes: number;
      tags?: string[];
      pipeline_tag?: string;
      lastModified?: string;
      gated?: boolean;
      cardData?: { modelSummary?: string };
      siblings?: Array<{ rfilename: string; size?: number }>;
    };

    const files = (data.siblings ?? [])
      .filter((f) => String(f.rfilename).endsWith(".gguf"))
      .map((f) => ({
        filename: f.rfilename,
        size: f.size ?? 0,
      }));

    const result = {
      id: data.id,
      author: data.author,
      downloads: data.downloads,
      likes: data.likes,
      tags: data.tags ?? [],
      pipelineTag: data.pipeline_tag,
      description: data.cardData?.modelSummary ?? null,
      updatedAt: data.lastModified,
      gated: data.gated,
      files,
    };

    setCache(cacheKey, result);
    return c.json(result);
  } catch (err) {
    log.error(`Model details failed: ${err}`);
    return c.json({ error: "Failed to fetch model details" }, 500);
  }
});

export { hfRoutes };
