/**
 * Frontend re-exports of shared capability derivers. Keeps existing import
 * paths in the Models view stable while routing through the canonical
 * source in `@bonobo/shared-schemas`.
 *
 * Prefer importing `capabilitiesFromHFResult` / `capabilitiesToTags`
 * directly from `@bonobo/shared-schemas` in new code.
 */

import {
  capabilitiesFromHFResult,
  capabilitiesToTags,
  type HFSearchResult,
  type PresetTag,
} from "@bonobo/shared-schemas";

export { capabilitiesFromHFResult, capabilitiesToTags } from "@bonobo/shared-schemas";

/** Convenience: HF search result → ordered `PresetTag[]` for `<CapabilityTags>`. */
export function capabilityTagsFor(result: HFSearchResult): PresetTag[] {
  return capabilitiesToTags(capabilitiesFromHFResult(result));
}

// Legacy single-capability checks — kept for callers that only need the
// boolean (BrowseTab facet sidebar). Both delegate to the shared deriver.
export function hasMmproj(result: HFSearchResult): boolean {
  return capabilitiesFromHFResult(result).vision;
}

export function hasToolCallingHint(result: HFSearchResult): boolean {
  return capabilitiesFromHFResult(result).toolUse;
}
