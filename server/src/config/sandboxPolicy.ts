/**
 * Sandbox policy for the run_code + exec_profile tools.
 *
 * **This file is now a re-export shim.** The implementation moved to
 * `./sandbox/` in 2026-05-11 (see `docs/roadmaps/2026-05-11-sandboxPolicy-refactor.md`).
 *
 * The legacy `import { ... } from "../config/sandboxPolicy.js"` path is
 * preserved so external consumers don't need to change. New code should
 * import from `./sandbox/index.js` directly.
 */

export * from "./sandbox/index.js";
