// server/src/services/knowledge/constants.ts
/**
 * Knowledge-module thresholds and batch sizes. Single source of truth.
 *
 * Two callers currently hard-code their own thresholds:
 *  - tools/memory/saveMemory.ts uses 0.65 for replace-on-similar
 *  - services/knowledge/memoryExtractor.ts uses 0.35 for novelty-skip
 * Plan 3 migrates both to import from here.
 */

export const NOVELTY_THRESHOLD = 0.35;
export const REPLACE_THRESHOLD = 0.65;

export const MAX_CHUNKS_PER_DOC = 200;
export const SAVE_BATCH_SIZE = 5;
export const DELETE_BATCH_SIZE = 5;

export const EMBEDDING_CACHE_SIZE = 500;

export const DOC_SUMMARY_TIMEOUT_MS = 30_000;
export const FACT_EXTRACT_TIMEOUT_MS = 15_000;

export const FACT_MIN_LENGTH = 8;
export const FACT_MAX_LENGTH = 500;

export const RETRY_MAX_ATTEMPTS = 2;
