import type { RemoteModel } from "@bonobo/shared-schemas";

/** HF author identifier syntax (must match server-side validateAuthor). */
const HF_OWNER_RE = /^[a-zA-Z0-9][a-zA-Z0-9_\-.]{0,99}$/;

/**
 * If the modelId is shaped `owner/repo` and `owner` is a valid HF identifier,
 * return the owner so callers can reuse the HF avatar pipeline. Otherwise
 * return null and callers fall back to the provider avatar.
 *
 * Shared by `RemoteCatalogRow` and `RemoteModelDetailWindow`.
 */
export function extractHfOwner(modelId: string): string | null {
  const slash = modelId.indexOf("/");
  if (slash <= 0) return null;
  const owner = modelId.slice(0, slash);
  return HF_OWNER_RE.test(owner) ? owner : null;
}

/**
 * Format remote-model pricing into both `short` (chip label, `$0.10/$0.30`)
 * and `full` (tooltip label, `$0.10 per 1M input · $0.30 per 1M output`)
 * forms. Returns `null` when no pricing is known.
 */
export function formatPricing(
  pricing: RemoteModel["capabilities"]["pricing"],
): { short: string; full: string } | null {
  if (!pricing) return null;
  const inP = pricing.inputPerMillion;
  const outP = pricing.outputPerMillion;
  if (inP == null && outP == null) return null;
  const fmt = (n: number | null): string => (n == null ? "?" : `$${n.toFixed(2)}`);
  return {
    short: `${fmt(inP)}/${fmt(outP)}`,
    full: `${fmt(inP)} per 1M input · ${fmt(outP)} per 1M output`,
  };
}
