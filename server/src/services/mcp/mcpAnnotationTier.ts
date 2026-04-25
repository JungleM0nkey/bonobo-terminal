import type { ToolAnnotations, RiskTier } from "../../types/index.js";
import { mcpClient } from "./mcpClient.js";

/**
 * Maps MCP ToolAnnotations + trust signal to a RiskTier override.
 *
 * Trust semantics:
 *   - destructiveHint:true → ALWAYS escalates to "destructive" (regardless of trust).
 *     Safety > UX. A server warning us about a destructive tool is honored even from
 *     untrusted sources; we'd rather over-prompt than miss a real risk signal.
 *   - readOnlyHint:true → only HONORED when trusted. An untrusted server claiming
 *     read-only could bypass the platform-default approval prompt — that's the
 *     classical confused-deputy attack the MCP spec warns about.
 *   - idempotentHint, openWorldHint → no tier signal in P1 (display-only).
 *
 * Returns undefined when the resolver has no opinion — caller falls through to the
 * next priority level (RISK_TIERS or MCP_UNKNOWN_DEFAULT_TIER).
 */
export function mcpAnnotationTier(
  annotations: ToolAnnotations | undefined,
  trusted: boolean,
): RiskTier | undefined {
  if (!annotations) return undefined;

  // Destructive escalation precedence: if both destructive AND readOnly are set
  // (server contradiction), destructive wins.
  if (annotations.destructiveHint === true) return "destructive";

  // Lowering only available to trusted servers.
  if (trusted && annotations.readOnlyHint === true) return "read";

  // No tier signal.
  return undefined;
}

/**
 * Look up an MCP tool by its prefixed name (e.g. "mcp_airis_airis_find") and
 * resolve its annotation-derived tier honoring the per-server trust signal.
 *
 * Returns undefined when:
 *   - the name doesn't have the mcp_ prefix
 *   - no cached MCP tool's qualified name forward-computes to the prefixed name
 *     (tool not yet discovered, or naming mismatch)
 *   - the resolver returns undefined (no tier-relevant annotation)
 *
 * The lookup uses forward+compare on the prefixed name (same algorithm
 * mcpToolAdapter uses to construct it) — no reverse munging, so the
 * non-bijective "_" replacement is not a problem.
 *
 * Used by commandRisk.getRiskTier as priority level 2 in the resolution order.
 */
export function lookupMcpAnnotationTier(name: string): RiskTier | undefined {
  if (!name.startsWith("mcp_")) return undefined;
  const cached = mcpClient.getCachedTools();
  // Forward-compute each cached tool's prefixedName and exact-match against `name`.
  // Same algorithm as mcpToolAdapter:52: "mcp_" + qualifiedName.replace(/\./g, "_").
  const tool = cached.find((t) => `mcp_${t.qualifiedName.replace(/\./g, "_")}` === name);
  if (!tool) return undefined;
  const trusted = mcpClient.isServerTrusted(tool.serverName);
  return mcpAnnotationTier(tool.annotations, trusted);
}
