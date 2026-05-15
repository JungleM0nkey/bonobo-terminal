import { z } from "zod";

export const BindingSuggestionSchema = z.object({
  capability: z.string(),
  hostId: z.string(),
  providerId: z.string(),
  port: z.number().int().positive(),
  modelHint: z.string().optional(),
  currentBinding: z
    .object({
      hostId: z.string(),
      providerId: z.string(),
      label: z.string(),
    })
    .optional(),
});

export const ModelGapSchema = z.object({
  capability: z.string(),
  hostId: z.string(),
  providerId: z.string(),
  status: z.enum(["ok", "missing-model", "model-unreachable"]),
  recommended: z
    .object({
      repoId: z.string(),
      quantHint: z.string().optional(),
      sizeBytes: z.number().int().nonnegative().optional(),
      rationale: z.string(),
    })
    .optional(),
});

export type BindingSuggestion = z.infer<typeof BindingSuggestionSchema>;
export type ModelGap = z.infer<typeof ModelGapSchema>;

export const BindingSuggestionListSchema = z.array(BindingSuggestionSchema);
export const ModelGapListSchema = z.array(ModelGapSchema);
