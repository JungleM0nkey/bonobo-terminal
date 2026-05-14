#!/usr/bin/env bun
/**
 * One-time script: re-embed all Qdrant memories with the new embedding model.
 *
 * Scrolls every point in the "memories" collection, re-embeds the `content`
 * payload field via Ollama, and upserts the point with the new vector.
 * Payloads are preserved as-is.
 *
 * Usage:  cd server && bun run scripts/reembed-qdrant.ts
 */

import { MELMBOX_HOST } from "../src/config/networkRegistry.js";

const QDRANT_URL = process.env.QDRANT_URL ?? `http://${MELMBOX_HOST}:6333`;
const COLLECTION = process.env.QDRANT_COLLECTION ?? "memories";
const OLLAMA_URL = process.env.EMBEDDING_BASE_URL ?? `http://${MELMBOX_HOST}:11434`;
const MODEL = process.env.EMBEDDING_MODEL ?? "argus-ai/pplx-embed-v1-0.6b:q8_0";
const BATCH_SIZE = 10; // embed + upsert this many at a time

interface QdrantPoint {
  id: string | number;
  vector?: number[];
  payload?: Record<string, unknown>;
}

interface ScrollResponse {
  result: {
    points: QdrantPoint[];
    next_page_offset: string | number | null;
  };
}

interface EmbeddingResponse {
  data: Array<{ embedding: number[]; index: number }>;
}

async function scrollAll(): Promise<QdrantPoint[]> {
  const points: QdrantPoint[] = [];
  let offset: string | number | null = null;

  do {
    const body: Record<string, unknown> = {
      limit: 100,
      with_payload: true,
      with_vector: false,
    };
    if (offset != null) body.offset = offset;

    const res = await fetch(`${QDRANT_URL}/collections/${COLLECTION}/points/scroll`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    if (!res.ok) throw new Error(`Qdrant scroll failed: ${res.status} ${await res.text()}`);

    const data = (await res.json()) as ScrollResponse;
    points.push(...data.result.points);
    offset = data.result.next_page_offset;
  } while (offset != null);

  return points;
}

async function embedBatch(texts: string[]): Promise<(number[] | null)[]> {
  const res = await fetch(`${OLLAMA_URL}/v1/embeddings`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: MODEL, input: texts }),
  });

  if (!res.ok) throw new Error(`Embedding failed: ${res.status} ${await res.text()}`);

  const data = (await res.json()) as EmbeddingResponse;
  const result: (number[] | null)[] = new Array(texts.length).fill(null);
  for (const item of data.data) {
    if (item.embedding?.length > 0) {
      result[item.index] = item.embedding;
    }
  }
  return result;
}

async function upsertPoints(points: Array<{ id: string | number; vector: number[]; payload: Record<string, unknown> }>) {
  const res = await fetch(`${QDRANT_URL}/collections/${COLLECTION}/points`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ points }),
  });

  if (!res.ok) throw new Error(`Qdrant upsert failed: ${res.status} ${await res.text()}`);
}

async function main() {
  console.log(`Re-embedding Qdrant collection "${COLLECTION}"`);
  console.log(`  Qdrant:  ${QDRANT_URL}`);
  console.log(`  Ollama:  ${OLLAMA_URL}`);
  console.log(`  Model:   ${MODEL}`);
  console.log();

  // 1. Scroll all points
  const allPoints = await scrollAll();
  console.log(`Found ${allPoints.length} points to re-embed\n`);

  if (allPoints.length === 0) {
    console.log("Nothing to do.");
    return;
  }

  let success = 0;
  let failed = 0;

  // 2. Process in batches
  for (let i = 0; i < allPoints.length; i += BATCH_SIZE) {
    const batch = allPoints.slice(i, i + BATCH_SIZE);
    const texts = batch.map((p) => String(p.payload?.content ?? ""));

    // Embed
    const vectors = await embedBatch(texts);

    // Build upsert payload (skip points where embedding failed)
    const upsertBatch: Array<{ id: string | number; vector: number[]; payload: Record<string, unknown> }> = [];
    for (let j = 0; j < batch.length; j++) {
      const vec = vectors[j];
      if (vec) {
        upsertBatch.push({
          id: batch[j].id,
          vector: vec,
          payload: batch[j].payload ?? {},
        });
        success++;
      } else {
        console.warn(`  SKIP point ${batch[j].id} — empty embedding`);
        failed++;
      }
    }

    // Upsert
    if (upsertBatch.length > 0) {
      await upsertPoints(upsertBatch);
    }

    const done = Math.min(i + BATCH_SIZE, allPoints.length);
    process.stdout.write(`\r  Progress: ${done}/${allPoints.length} points`);
  }

  console.log(`\n\nDone! ${success} re-embedded, ${failed} failed.`);
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
