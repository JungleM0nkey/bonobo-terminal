/**
 * Drift assertion tests.
 *
 * Function is parameterised — no module mocking needed. Tests pass synthetic
 * arrays directly. The "real-data path" test catches the production case
 * (post-Task-1 the actual JSON + RISK_TIERS must agree).
 */
import { describe, it, expect } from "bun:test";
import { assertNoToolTierDrift } from "../../../config/toolDefs/driftAssertion.js";
import { RISK_TIERS } from "../../../services/tools/commandRisk.js";
import type { ToolDefinition, RiskTier } from "../../../types/index.js";

const fakeTool = (name: string, riskTier: RiskTier): ToolDefinition => ({
  name,
  description: "fake",
  parameters: { type: "object", properties: {} },
  riskTier,
  category: "system",
});

describe("assertNoToolTierDrift", () => {
  it("passes silently with the real production data (post-Task-1)", () => {
    expect(() => assertNoToolTierDrift()).not.toThrow();
  });

  it("throws when JSON and runtime disagree on a single tool", () => {
    const tools: ToolDefinition[] = [fakeTool("x", "read")];
    const tiers: Record<string, RiskTier> = { x: "execute" };
    expect(() => assertNoToolTierDrift(tools, tiers)).toThrow(/x: JSON=read runtime=execute/);
  });

  it("throws and lists every drifted tool when multiple disagree", () => {
    const tools: ToolDefinition[] = [
      fakeTool("a", "read"),
      fakeTool("b", "write"),
      fakeTool("c", "execute"),  // agrees — should not appear in error
    ];
    const tiers: Record<string, RiskTier> = { a: "execute", b: "destructive", c: "execute" };
    let err: Error | undefined;
    try {
      assertNoToolTierDrift(tools, tiers);
    } catch (e) {
      err = e as Error;
    }
    expect(err).toBeDefined();
    expect(err!.message).toContain("a: JSON=read runtime=execute");
    expect(err!.message).toContain("b: JSON=write runtime=destructive");
    expect(err!.message).not.toContain("c:");
  });

  it("skips tools missing from RISK_TIERS (sparse-override semantics)", () => {
    const tools: ToolDefinition[] = [fakeTool("y", "read")];
    expect(() => assertNoToolTierDrift(tools, {})).not.toThrow();
  });

  it("includes the BONOBO_SKIP_TIER_DRIFT_CHECK escape-hatch hint in the error message", () => {
    const tools: ToolDefinition[] = [fakeTool("x", "read")];
    expect(() => assertNoToolTierDrift(tools, { x: "execute" })).toThrow(/BONOBO_SKIP_TIER_DRIFT_CHECK/);
  });
});

describe("generate_video runtime regression guard (commit-1 invariant)", () => {
  it("RISK_TIERS.generate_video is 'execute'", () => {
    // If commit 1 (the runtime tier bump) is reverted, this test fails BEFORE
    // the drift assertion test does — surfaces the root cause faster.
    expect(RISK_TIERS.generate_video).toBe("execute");
  });
});
