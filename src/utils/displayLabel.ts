/**
 * Centralised resolver for the human-readable label of a tool.
 * Used by:
 * - ToolRow.tsx (toolbox UI)
 * - ChatMessage.tsx (approval card)
 * - any future UI surface that needs to show a tool's label
 *
 * Falls back through three layers in priority order:
 *   1. payload.displayName (from a WebSocket approval message — wins when set)
 *   2. tool.title           (from the JSON catalog — main case for built-ins)
 *   3. payload.name / tool.name (snake_case identifier — fallback for MCP tools without a title)
 *
 * Both args are optional, but when provided each MUST carry `name`. Per the
 * WS approval payload contract (see spec §4.7.1) and the JSON catalog schema,
 * `name` is always known where this helper is called from. The "(unknown tool)"
 * sentinel only fires for the degenerate `displayLabel()` no-arg call, which
 * the type signature still allows for caller flexibility but should never
 * happen in practice.
 */
export function displayLabel(
  payload?: { displayName?: string; name: string },
  tool?: { title?: string; name: string },
): string {
  return payload?.displayName ?? tool?.title ?? payload?.name ?? tool?.name ?? "(unknown tool)";
}
