// ---------------------------------------------------------------------------
// Back-compat shim. The implementation has moved to ./modelPortal/ — see the
// barrel at ./modelPortal/index.ts. New code should import from
// `services/modelPortal` directly. This shim keeps existing consumers
// (`stores/modelsStore.ts`, modal components, etc.) working without churn.
// ---------------------------------------------------------------------------
export * from "./modelPortal/index.js";
