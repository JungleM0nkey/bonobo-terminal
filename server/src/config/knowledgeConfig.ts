/**
 * Knowledge subsystem config loader.
 *
 * Precedence (high → low):
 *   1. `server/data/knowledge-config.json` (gitignored, runtime-mutable)
 *   2. Env vars: QDRANT_URL, QDRANT_COLLECTION, EMBEDDING_BASE_URL,
 *      EMBEDDING_MODEL, EMBEDDING_TIMEOUT_MS
 *   3. Capabilities runtime — resolve the URL from the bound provider's host
 *      via `resolveCapabilityBaseUrl(capability)`. Returns empty string when
 *      neither env vars nor a binding exists; consumers' `isAvailable()` then
 *      returns false and the caller degrades.
 *
 * The runtime-resolution step replaces the legacy `networkRegistry.MELMBOX_HOST`
 * fallback (Phase C+1, 2026-05-14). Behavior on the dev box is unchanged
 * because env-bootstrap synthesizes a binding at init time before
 * `loadKnowledgeConfig()` is called.
 *
 * Validation is hand-rolled (matches `modelPresets.ts` / `limits.ts` pattern —
 * Ajv is only a transitive dep). Bad shape → `process.exit(78)` before HTTP bind.
 */

import { existsSync, readFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { saveJson } from "../utils/jsonFileStore.js";
import { resolveCapabilityBaseUrl } from "../services/capabilities/resolveUrl.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_DATA_PATH = join(__dirname, "../../data/knowledge-config.json");
let _dataPathOverride: string | null = null;
function dataPath(): string {
  return _dataPathOverride ?? DEFAULT_DATA_PATH;
}

/** Test-only — point the loader/saver at a temp file. Pass null to restore. */
export function setKnowledgeConfigPathForTesting(p: string | null): void {
  _dataPathOverride = p;
  _cached = null;
}

// ── Public types ────────────────────────────────────────────────────────────

export interface VectorStoreConfig {
  provider: "qdrant";
  url: string;
  collection: string;
  apiKey: string | null;
  timeoutMs: number;
}

export interface EmbeddingsConfig {
  provider: "ollama";
  baseUrl: string;
  model: string;
  /** null ⇒ probe at init (Phase 3); for now, falls back to 1024. */
  dimensions: number | null;
  timeoutMs: number;
  cacheSize: number;
  maxInputTokens: number;
}

export interface KnowledgeConfig {
  vectorStore: VectorStoreConfig;
  embeddings: EmbeddingsConfig;
}

// ── Built-in defaults ───────────────────────────────────────────────────────
//
// URL defaults come from the capabilities runtime via `resolveCapabilityBaseUrl`
// (see resolution below). Everything else is a true constant.

const BUILTIN_VECTOR_STORE: Omit<VectorStoreConfig, "url"> = {
  provider: "qdrant",
  collection: "memories",
  apiKey: null,
  timeoutMs: 5000,
};

const BUILTIN_EMBEDDINGS: Omit<EmbeddingsConfig, "baseUrl"> = {
  provider: "ollama",
  model: "argus-ai/pplx-embed-v1-0.6b:q8_0",
  dimensions: 1024,
  timeoutMs: 5000,
  cacheSize: 500,
  maxInputTokens: 512,
};

/**
 * Resolve the qdrant URL from the bound `vector-store` capability.
 * Empty string when no binding exists — consumers' `isAvailable()` returns
 * false and the caller degrades.
 */
function defaultVectorStoreUrl(): string {
  return resolveCapabilityBaseUrl("vector-store") ?? "";
}

/**
 * Resolve the ollama embeddings base URL from the bound `embed` capability.
 * Empty string when no binding exists.
 */
function defaultEmbeddingsBaseUrl(): string {
  return resolveCapabilityBaseUrl("embed") ?? "";
}

// ── Validation ──────────────────────────────────────────────────────────────

type FailFn = (msg: string) => never;

function failExit(msg: string): never {
  process.stderr.write(`[knowledgeConfig] ${msg}\n`);
  // Match assertNoToolTierDrift exit code (sysexits EX_CONFIG).
  process.exit(78);
}

function failThrow(msg: string): never {
  throw new Error(msg);
}

function isPosInt(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v > 0;
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === "string" && v.length > 0;
}

function validateVectorStore(raw: unknown, where: string, fail: FailFn = failExit): Partial<VectorStoreConfig> {
  if (typeof raw !== "object" || raw === null) {
    fail(`${where}: vectorStore must be an object`);
  }
  const v = raw as Record<string, unknown>;
  if (v.provider !== undefined && v.provider !== "qdrant") {
    fail(`${where}: vectorStore.provider must be "qdrant" (got ${JSON.stringify(v.provider)})`);
  }
  if (v.url !== undefined && !isNonEmptyString(v.url)) fail(`${where}: vectorStore.url must be a non-empty string`);
  if (v.collection !== undefined && !isNonEmptyString(v.collection)) fail(`${where}: vectorStore.collection must be a non-empty string`);
  if (v.apiKey !== undefined && v.apiKey !== null && typeof v.apiKey !== "string") fail(`${where}: vectorStore.apiKey must be string or null`);
  if (v.timeoutMs !== undefined && !isPosInt(v.timeoutMs)) fail(`${where}: vectorStore.timeoutMs must be a positive integer`);
  return {
    provider: "qdrant",
    url: v.url as string | undefined,
    collection: v.collection as string | undefined,
    apiKey: (v.apiKey as string | null | undefined) ?? undefined,
    timeoutMs: v.timeoutMs as number | undefined,
  };
}

function validateEmbeddings(raw: unknown, where: string, fail: FailFn = failExit): Partial<EmbeddingsConfig> {
  if (typeof raw !== "object" || raw === null) {
    fail(`${where}: embeddings must be an object`);
  }
  const v = raw as Record<string, unknown>;
  if (v.provider !== undefined && v.provider !== "ollama") {
    fail(`${where}: embeddings.provider must be "ollama" (got ${JSON.stringify(v.provider)})`);
  }
  if (v.baseUrl !== undefined && !isNonEmptyString(v.baseUrl)) fail(`${where}: embeddings.baseUrl must be a non-empty string`);
  if (v.model !== undefined && !isNonEmptyString(v.model)) fail(`${where}: embeddings.model must be a non-empty string`);
  if (v.dimensions !== undefined && v.dimensions !== null && !isPosInt(v.dimensions)) {
    fail(`${where}: embeddings.dimensions must be a positive integer or null`);
  }
  if (v.timeoutMs !== undefined && !isPosInt(v.timeoutMs)) fail(`${where}: embeddings.timeoutMs must be a positive integer`);
  if (v.cacheSize !== undefined && !(typeof v.cacheSize === "number" && Number.isInteger(v.cacheSize) && v.cacheSize >= 0)) {
    fail(`${where}: embeddings.cacheSize must be a non-negative integer`);
  }
  if (v.maxInputTokens !== undefined && !isPosInt(v.maxInputTokens)) fail(`${where}: embeddings.maxInputTokens must be a positive integer`);
  return {
    provider: "ollama",
    baseUrl: v.baseUrl as string | undefined,
    model: v.model as string | undefined,
    dimensions: (v.dimensions as number | null | undefined) ?? undefined,
    timeoutMs: v.timeoutMs as number | undefined,
    cacheSize: v.cacheSize as number | undefined,
    maxInputTokens: v.maxInputTokens as number | undefined,
  };
}

// ── Resolution ──────────────────────────────────────────────────────────────

/**
 * Layer the three sources. Returns a fully-resolved KnowledgeConfig.
 *
 * Exported for tests; callers should use `loadKnowledgeConfig()` for the
 * disk-backed singleton.
 */
export function resolveKnowledgeConfig(
  fileConfig: { vectorStore?: Partial<VectorStoreConfig>; embeddings?: Partial<EmbeddingsConfig> } = {},
  env: NodeJS.ProcessEnv = process.env,
): KnowledgeConfig {
  const fileVS = fileConfig.vectorStore ?? {};
  const fileEM = fileConfig.embeddings ?? {};

  const envQdrantUrl = env.QDRANT_URL;
  const envQdrantCollection = env.QDRANT_COLLECTION;
  const envEmbedBase = env.EMBEDDING_BASE_URL;
  const envEmbedModel = env.EMBEDDING_MODEL;
  const envEmbedTimeout = (() => {
    const v = env.EMBEDDING_TIMEOUT_MS;
    if (v === undefined) return undefined;
    const n = parseInt(v, 10);
    return Number.isNaN(n) ? undefined : n;
  })();

  return {
    vectorStore: {
      provider: "qdrant",
      url: fileVS.url ?? envQdrantUrl ?? defaultVectorStoreUrl(),
      collection: fileVS.collection ?? envQdrantCollection ?? BUILTIN_VECTOR_STORE.collection,
      apiKey: fileVS.apiKey === undefined ? BUILTIN_VECTOR_STORE.apiKey : fileVS.apiKey,
      timeoutMs: fileVS.timeoutMs ?? BUILTIN_VECTOR_STORE.timeoutMs,
    },
    embeddings: {
      provider: "ollama",
      baseUrl: fileEM.baseUrl ?? envEmbedBase ?? defaultEmbeddingsBaseUrl(),
      model: fileEM.model ?? envEmbedModel ?? BUILTIN_EMBEDDINGS.model,
      dimensions: fileEM.dimensions === undefined ? BUILTIN_EMBEDDINGS.dimensions : fileEM.dimensions,
      timeoutMs: fileEM.timeoutMs ?? envEmbedTimeout ?? BUILTIN_EMBEDDINGS.timeoutMs,
      cacheSize: fileEM.cacheSize ?? BUILTIN_EMBEDDINGS.cacheSize,
      maxInputTokens: fileEM.maxInputTokens ?? BUILTIN_EMBEDDINGS.maxInputTokens,
    },
  };
}

// ── Disk-backed singleton ───────────────────────────────────────────────────

let _cached: KnowledgeConfig | null = null;

/**
 * Load the resolved KnowledgeConfig. Reads `knowledge-config.json` if present,
 * validates, layers env + built-ins, and caches the result.
 */
export function loadKnowledgeConfig(): KnowledgeConfig {
  if (_cached) return _cached;

  let fileRaw: { vectorStore?: Partial<VectorStoreConfig>; embeddings?: Partial<EmbeddingsConfig> } = {};
  if (existsSync(dataPath())) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(dataPath(), "utf-8"));
    } catch (err) {
      failExit(`Failed to parse ${dataPath()}: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (typeof parsed !== "object" || parsed === null) {
      failExit(`${dataPath()}: top-level must be an object`);
    }
    const obj = parsed as Record<string, unknown>;
    // Strip $schema; reject other unknown top-level keys.
    for (const key of Object.keys(obj)) {
      if (key !== "$schema" && key !== "vectorStore" && key !== "embeddings") {
        failExit(`${dataPath()}: unexpected top-level key "${key}"`);
      }
    }
    if (obj.vectorStore !== undefined) {
      fileRaw.vectorStore = validateVectorStore(obj.vectorStore, dataPath());
    }
    if (obj.embeddings !== undefined) {
      fileRaw.embeddings = validateEmbeddings(obj.embeddings, dataPath());
    }
  }

  _cached = resolveKnowledgeConfig(fileRaw);
  return _cached;
}

/** Test-only — drop the cached config so the next call re-reads the disk + env. */
export function resetKnowledgeConfigForTesting(): void {
  _cached = null;
}

// ── Persistence ─────────────────────────────────────────────────────────────

/**
 * Persist a config to `knowledge-config.json` (atomic write) and refresh the
 * cached singleton so subsequent `loadKnowledgeConfig()` calls return the new
 * shape. Caller is expected to have validated the input via the same shape
 * checks the loader uses (route handler validates before calling here).
 *
 * The persisted shape strips runtime-only fields and writes only what the
 * file schema accepts; we round-trip through the loader to keep the on-disk
 * format and validation surface in lockstep.
 */
export function saveKnowledgeConfig(next: KnowledgeConfig): KnowledgeConfig {
  const onDisk = {
    $schema: "./schemas/knowledge-config.schema.json",
    vectorStore: {
      provider: next.vectorStore.provider,
      url: next.vectorStore.url,
      collection: next.vectorStore.collection,
      apiKey: next.vectorStore.apiKey,
      timeoutMs: next.vectorStore.timeoutMs,
    },
    embeddings: {
      provider: next.embeddings.provider,
      baseUrl: next.embeddings.baseUrl,
      model: next.embeddings.model,
      dimensions: next.embeddings.dimensions,
      timeoutMs: next.embeddings.timeoutMs,
      cacheSize: next.embeddings.cacheSize,
      maxInputTokens: next.embeddings.maxInputTokens,
    },
  };
  saveJson(dataPath(), onDisk);
  _cached = null;
  return loadKnowledgeConfig();
}

/**
 * Validate a candidate config (same checks the file loader uses). Returns the
 * fully-resolved config or throws an `Error` with a human-readable message.
 *
 * Differs from `loadKnowledgeConfig` in two ways: (1) runs in-memory against
 * a JS object — no disk I/O, (2) throws instead of `process.exit(78)`.
 */
export function validateKnowledgeConfigInput(raw: unknown): KnowledgeConfig {
  if (typeof raw !== "object" || raw === null) {
    throw new Error("config must be an object");
  }
  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (key !== "$schema" && key !== "vectorStore" && key !== "embeddings") {
      throw new Error(`unexpected top-level key "${key}"`);
    }
  }
  const file: { vectorStore?: Partial<VectorStoreConfig>; embeddings?: Partial<EmbeddingsConfig> } = {};
  if (obj.vectorStore !== undefined) {
    file.vectorStore = validateVectorStore(obj.vectorStore, "config", failThrow);
  }
  if (obj.embeddings !== undefined) {
    file.embeddings = validateEmbeddings(obj.embeddings, "config", failThrow);
  }
  return resolveKnowledgeConfig(file);
}
