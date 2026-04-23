import { describe, it, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  TOOL_CATEGORIES,
  TOOL_CATEGORY_MAP,
  getCategoryForTool,
  computeAvailability,
  computeToggleable,
  getToolTokenCost,
  resetTokenCostCache,
} from "../../config/toolDisplay.js";
import { ALL_TOOL_DEFINITIONS } from "../../config/toolDefinitions.js";

const JSON_PATH = join(__dirname, "../../../data/tool-definitions.json");

describe("toolDisplay — AC-B1 coverage", () => {
  it("every tool name in tool-definitions.json appears in TOOL_CATEGORY_MAP", () => {
    const raw = JSON.parse(readFileSync(JSON_PATH, "utf-8"));
    delete raw.$schema;
    const allNames = Object.values(raw as Record<string, Array<{ name: string }>>)
      .flat()
      .map((t) => t.name);
    const mapped = Object.keys(TOOL_CATEGORY_MAP);
    const missing = allNames.filter((n) => !mapped.includes(n));
    expect(missing).toEqual([]);
  });

  it("every TOOL_CATEGORY_MAP entry has a corresponding TOOL_CATEGORIES id", () => {
    const categoryIds = new Set(TOOL_CATEGORIES.map((c) => c.id));
    const unknownIds = Object.values(TOOL_CATEGORY_MAP).filter((id) => !categoryIds.has(id));
    expect(unknownIds).toEqual([]);
  });
});

describe("toolDisplay — AC-B14 count coherence", () => {
  it("ALL_TOOL_DEFINITIONS length equals JSON-derived count", () => {
    const raw = JSON.parse(readFileSync(JSON_PATH, "utf-8"));
    delete raw.$schema;
    const jsonCount = (Object.values(raw) as Array<Array<unknown>>)
      .filter(Array.isArray)
      .reduce((a, b) => a + b.length, 0);
    expect(ALL_TOOL_DEFINITIONS.length).toBe(jsonCount);
  });
});

describe("toolDisplay — availability derivation", () => {
  it("exec_command → always", () => {
    expect(computeAvailability("exec_command")).toBe("always");
  });
  it("generate_video → discoverable", () => {
    expect(computeAvailability("generate_video")).toBe("discoverable");
  });
  it("analyze_image → conditional", () => {
    expect(computeAvailability("analyze_image")).toBe("conditional");
  });
  it("web_crawl → triggered", () => {
    expect(computeAvailability("web_crawl")).toBe("triggered");
  });
  it("computeToggleable('always') === false", () => {
    expect(computeToggleable("always")).toBe(false);
  });
  it("computeToggleable('triggered') === true", () => {
    expect(computeToggleable("triggered")).toBe(true);
  });
});

describe("toolDisplay — token cost cache", () => {
  it("returns > 0 for every known tool", async () => {
    for (const tool of ALL_TOOL_DEFINITIONS) {
      expect(await getToolTokenCost(tool.name)).toBeGreaterThan(0);
    }
  });
  it("returns 0 for unknown tool name", async () => {
    expect(await getToolTokenCost("nonexistent_tool_xyz")).toBe(0);
  });
  it("resetTokenCostCache forces next call to rebuild", async () => {
    const sample = ALL_TOOL_DEFINITIONS[0]!.name;
    const first = await getToolTokenCost(sample);
    expect(first).toBeGreaterThan(0);
    resetTokenCostCache();
    const second = await getToolTokenCost(sample);
    expect(second).toBe(first);
  });
});

describe("toolDisplay — category fallback", () => {
  it("getCategoryForTool returns 'system' category for unknown name", () => {
    expect(getCategoryForTool("nonexistent_tool").id).toBe("system");
  });
});
