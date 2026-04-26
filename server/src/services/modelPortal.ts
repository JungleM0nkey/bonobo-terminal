/**
 * Models portal — public surface re-exported from the focused modules
 * under `./modelPortal/`. This shim preserves the historical import path
 * (`from "../services/modelPortal.js"`) used throughout the codebase
 * (routes/models.ts, the test suite, orphanMatcher, etc.) while the
 * implementation lives in:
 *
 *   modelPortal/index.ts        the actual barrel
 *   modelPortal/{filenames,gguf,presets,download,updates,inventory,migration,events}.ts
 *   modelPortal/hf/{client,failureCounter,search,repo,avatar,token}.ts
 *
 * If you're adding a new export, add it to the focused module first and
 * then re-export it from `modelPortal/index.ts`. This file is just a
 * one-liner alias.
 */

export * from "./modelPortal/index.js";
