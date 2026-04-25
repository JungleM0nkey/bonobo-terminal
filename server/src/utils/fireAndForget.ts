/**
 * @deprecated Use `trackedTask` from `./trackedTask.js` directly. This shim
 * exists for backward compatibility during the migration. New call sites must
 * use `trackedTask`. Existing call sites will be migrated in Phase B (this PR).
 */
export { trackedTask as fireAndForget } from "./trackedTask.js";
