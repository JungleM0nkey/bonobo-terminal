import { registerProvider, getProvider } from "../registry.js";
import { openaiCompatProvider } from "./provider.js";

// Idempotent: see note in ../ollama/index.ts.
if (!getProvider(openaiCompatProvider.id)) {
  registerProvider(openaiCompatProvider);
}
