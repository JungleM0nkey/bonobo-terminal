import { describe, it, expect } from "bun:test";
import data from "../../../../data/tool-definitions.json" with { type: "json" };
import { ALL_TOOL_DEFINITIONS } from "../../../config/toolDefs/index.js";

describe("tool-definitions.json", () => {
  it("loads via the production loader path (with { type: 'json' })", () => {
    expect(Array.isArray(data.tools)).toBe(true);
    expect(data.tools.length).toBe(60); // +write_files +update_progress (2026-05-11) +resolve_model_query (2026-05-13)
  });

  it("ALL_TOOL_DEFINITIONS reflects the JSON tools array", () => {
    expect(ALL_TOOL_DEFINITIONS.length).toBe(60);
    expect(ALL_TOOL_DEFINITIONS[0].name).toBe(data.tools[0].name);
  });

  it("every entry has the required fields", () => {
    for (const t of ALL_TOOL_DEFINITIONS) {
      expect(typeof t.name).toBe("string");
      expect(typeof t.title).toBe("string");
      expect(typeof t.category).toBe("string");
      expect(typeof t.description).toBe("string");
      expect(typeof t.parameters).toBe("object");
      expect(typeof t.riskTier).toBe("string");
    }
  });

  it("is sorted by (category, name)", () => {
    const tools = data.tools as Array<{ name: string; category: string }>;
    const sorted = [...tools].sort((a, b) =>
      a.category.localeCompare(b.category) || a.name.localeCompare(b.name)
    );
    expect(tools.map((t) => `${t.category}:${t.name}`)).toEqual(
      sorted.map((t) => `${t.category}:${t.name}`)
    );
  });
});
