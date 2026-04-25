/**
 * @bonobo/shared-schemas — single source of truth for HF Model Portal
 * runtime shapes. Consumed by both workspaces:
 *
 *   - `server/` validates HF responses on ingress and portal responses on egress.
 *   - `src/` validates incoming portal responses via Zod instead of unchecked
 *     `as T` casts.
 *
 * Egress (portal → frontend) schemas live in `src/modelPortal.ts`.
 * Ingress (HF → server) schemas live in `src/hfIngress.ts`.
 *
 * Both schema collections are deliberately separate: HF adding a field
 * shouldn't automatically leak it to the frontend.
 */

export * from "./src/modelPortal.js";
export * from "./src/hfIngress.js";
export * from "./src/knowledgeMap.js";
export * from "./src/llama.js";

