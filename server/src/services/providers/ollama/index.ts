import { registerProvider, getProvider } from "../registry.js";
import { ollamaProvider } from "./provider.js";

// Idempotent: tests sometimes register providers directly before this
// side-effect import runs (e.g. routes/capabilities.test.ts), so guard
// against a duplicate-registration throw. In production this branch is
// effectively unreachable.
if (!getProvider(ollamaProvider.id)) {
  registerProvider(ollamaProvider);
}
