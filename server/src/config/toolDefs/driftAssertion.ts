import { ALL_TOOL_DEFINITIONS } from "./index.js";
import { RISK_TIERS } from "../../services/tools/commandRisk.js";
import type { RiskTier, ToolDefinition } from "../../types/index.js";
import { createLogger } from "../../utils/logger.js";

const log = createLogger("driftAssertion");

/**
 * Throws if any tool's JSON `riskTier` disagrees with `commandRisk.RISK_TIERS[name]`.
 * Tools NOT in `RISK_TIERS` skip the check — that map is a sparse override, not an enumeration.
 *
 * Parameters default to the production module-level constants; tests pass synthetic
 * arrays directly so no module-mocking is required.
 *
 * Called once from server entry before HTTP bind.
 */
export function assertNoToolTierDrift(
  tools: ToolDefinition[] = ALL_TOOL_DEFINITIONS,
  riskTiers: Record<string, RiskTier> = RISK_TIERS,
): void {
  const drift: { tool: string; json: RiskTier; runtime: RiskTier }[] = [];
  for (const def of tools) {
    const runtime = riskTiers[def.name];
    if (runtime === undefined) continue;
    if (runtime !== def.riskTier) {
      drift.push({ tool: def.name, json: def.riskTier, runtime });
    }
  }
  if (drift.length === 0) return;

  const lines = drift.map((d) => `  ${d.tool}: JSON=${d.json} runtime=${d.runtime}`).join("\n");
  log.error(`tool_tier_drift: ${drift.length} tool(s) have mismatched risk tiers:\n${lines}`);
  throw new Error(
    `Tool risk tier drift detected — JSON and commandRisk.RISK_TIERS disagree:\n${lines}\n` +
    `Fix one side or the other in server/data/tool-definitions.json or server/src/services/tools/commandRisk.ts.\n` +
    `(For local triage only — never in production: BONOBO_SKIP_TIER_DRIFT_CHECK=1 bun run dev:server)`,
  );
}
