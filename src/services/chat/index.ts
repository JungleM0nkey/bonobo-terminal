// ---------------------------------------------------------------------------
// chat — frontend SSE client for POST /api/chat and POST /api/chat/upload.
//
// Public surface is grouped across sibling files; this barrel is the canonical
// import path. Consumers should import from `services/chat` (or, transitionally,
// `services/chatService` which re-exports this barrel).
// ---------------------------------------------------------------------------

export type { SSECallbacks } from "./types.js";
export { streamChat, streamChatWithFile } from "./streamChat.js";
