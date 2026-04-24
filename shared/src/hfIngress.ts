/**
 * Ingress schemas — shapes HuggingFace sends to the Bonobo server.
 *
 * These describe the *external* contract that we do not own. Every schema
 * uses `.passthrough()` so HF adding a field upstream doesn't fail-stop our
 * ingest path — we only assert the fields we actually consume. Separate
 * from the egress schemas (src/modelPortal.ts) on purpose so HF drift
 * doesn't automatically surface to the client.
 *
 * Sources of truth for the shapes these cover:
 *   - server/src/services/modelPortal.ts (`searchModels`, `getRepoInfo`,
 *     `getRepoTree`, `resolveFile`)
 *   - live captures in __tests__/fixtures/hf/
 */

import { z } from "zod";

/**
 * HF "gated" field. Known values: false | "auto" | "manual".
 * Left as `z.union` rather than a strict enum so unexpected new values
 * just parse through — we only care about these three today.
 */
export const HFGatedSchema = z.union([
  z.literal(false),
  z.literal("auto"),
  z.literal("manual"),
]);
export type HFGated = z.infer<typeof HFGatedSchema>;

/**
 * One sibling row on an HF repo. HF uses `rfilename` everywhere on the
 * top-level repo-info / search responses. Passthrough so HF-added metadata
 * (e.g. future `blobId` fields) doesn't fail the parse.
 */
export const HFSiblingSchema = z
  .object({
    rfilename: z.string(),
    size: z.number().optional(),
  })
  .passthrough();
export type HFSibling = z.infer<typeof HFSiblingSchema>;

/**
 * One item in the response from `GET https://huggingface.co/api/models`.
 * Only fields the Bonobo server actually consumes are declared; everything
 * else passes through.
 *
 * Matches what `server.services.modelPortal.ts:searchModels` reads via
 *   raw.{id, author, downloads, likes, tags, lastModified, gated, siblings}.
 */
export const HFModelListItemSchema = z
  .object({
    id: z.string(),
    author: z.string().optional(),
    downloads: z.number().optional(),
    likes: z.number().optional(),
    tags: z.array(z.string()).optional(),
    lastModified: z.string().optional(),
    gated: HFGatedSchema.optional(),
    siblings: z.array(HFSiblingSchema).optional(),
  })
  .passthrough();
export type HFModelListItem = z.infer<typeof HFModelListItemSchema>;

export const HFModelListResponseSchema = z.array(HFModelListItemSchema);
export type HFModelListResponse = z.infer<typeof HFModelListResponseSchema>;

/**
 * Response from `GET https://huggingface.co/api/models/:id`.
 * Superset of HFModelListItem plus `sha`. Passthrough matches the same
 * resilience posture as the list endpoint.
 */
export const HFRepoInfoSchema = HFModelListItemSchema.extend({
  sha: z.string().optional(),
}).passthrough();
export type HFRepoInfo = z.infer<typeof HFRepoInfoSchema>;

/**
 * One row in the response from `GET /api/models/:id/tree/:rev` (HF upstream).
 * HF uses `path` here even though `siblings[]` on the repo-info surface uses
 * `rfilename`. The Bonobo server normalizes `path` → `rfilename` on ingest —
 * this schema captures the raw upstream shape, *not* the normalized one.
 *
 * Server source: server/src/services/modelPortal.ts:HFTreeRow
 */
/**
 * NOTE: HF's tree endpoint actually returns `{ oid, size, pointerSize }` for
 * an LFS-backed file — NOT `{ sha256 }`. The sha256 digest is usually encoded
 * in the `oid` field for LFS pointers (`sha256:<hex>` or just the hex). The
 * server's internal `HFTreeRow` interface currently mislabels this field as
 * `sha256`, producing `lfs.oid` on the wire but typing it as `lfs.sha256` —
 * a latent shape-drift bug this roadmap's Cluster C is designed to surface.
 *
 * Ingress here matches REALITY, not the server's declared interface.
 */
export const HFTreeLfsSchema = z
  .object({
    oid: z.string(),
    size: z.number(),
    pointerSize: z.number().optional(),
  })
  .passthrough();
export type HFTreeLfs = z.infer<typeof HFTreeLfsSchema>;

export const HFTreeRowSchema = z
  .object({
    path: z.string(),
    size: z.number(),
    oid: z.string(),
    type: z.string().optional(), // "file" | "directory"
    lfs: HFTreeLfsSchema.optional(),
  })
  .passthrough();
export type HFTreeRow = z.infer<typeof HFTreeRowSchema>;

export const HFTreeResponseSchema = z.array(HFTreeRowSchema);
export type HFTreeResponse = z.infer<typeof HFTreeResponseSchema>;

/**
 * Response from `GET https://huggingface.co/api/whoami-v2`.
 * Consumed by server.services.modelPortal.ts:validateToken.
 */
export const HFWhoamiResponseSchema = z
  .object({
    name: z.string().optional(),
    fullname: z.string().optional(),
    plan: z.string().optional(),
  })
  .passthrough();
export type HFWhoamiResponse = z.infer<typeof HFWhoamiResponseSchema>;
