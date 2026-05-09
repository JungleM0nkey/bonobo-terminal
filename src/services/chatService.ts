// ---------------------------------------------------------------------------
// Back-compat shim. The implementation has moved to ./chat/ — see the
// barrel at ./chat/index.ts. New code should import from `services/chat`
// directly. This shim keeps existing consumers (`hooks/useChat.ts`, etc.)
// working without churn.
// ---------------------------------------------------------------------------
export * from "./chat/index.js";
