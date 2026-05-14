import { registerProvider, getProvider } from "../registry.js";
import { meilisearchProvider } from "./provider.js";

// Idempotent: tests sometimes register providers directly before this
// side-effect import runs, so guard against a duplicate-registration
// throw. In production this branch is effectively unreachable.
if (!getProvider(meilisearchProvider.id)) {
  registerProvider(meilisearchProvider);
}
