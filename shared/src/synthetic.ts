/**
 * Egress schemas for `/api/synthetic/*` routes.
 *
 * Server source: server/src/routes/models/remote/synthetic.ts
 * Frontend types: @bonobo/ui (SyntheticStatusData, ProviderStatus)
 */

import { z } from "zod";

const QuotaSchema = z
  .object({
    limit: z.number(),
    requests: z.number(),
    renewsAt: z.string(),
  })
  .nullable()
  .optional();

// ---------------------------------------------------------------------------
// GET /api/synthetic/status
// ---------------------------------------------------------------------------

/** Wire shape of `GET /api/synthetic/status`. Mirrors `SyntheticStatusData` from `@bonobo/ui`. */
export const SyntheticStatusSchema = z
  .object({
    connected: z.boolean(),
    error: z.string().optional(),
    quota: QuotaSchema,
  })
  .passthrough();
export type SyntheticStatusEgress = z.infer<typeof SyntheticStatusSchema>;

// ---------------------------------------------------------------------------
// GET /api/synthetic/provider-status/:provider
// ---------------------------------------------------------------------------

/** Wire shape of `GET /api/synthetic/provider-status/:provider`. Mirrors `ProviderStatus`. */
export const ProviderStatusSchema = z
  .object({
    connected: z.boolean(),
    error: z.string().optional(),
    needsKey: z.boolean().optional(),
    quota: QuotaSchema,
  })
  .passthrough();
export type ProviderStatusEgress = z.infer<typeof ProviderStatusSchema>;

// ---------------------------------------------------------------------------
// GET /api/synthetic/usage/:provider
// ---------------------------------------------------------------------------

export const ProviderUsageSchema = z.object({
  spent: z.number(),
  budget: z.number(),
  inputTokens: z.number(),
  outputTokens: z.number(),
});
export type ProviderUsageEgress = z.infer<typeof ProviderUsageSchema>;
