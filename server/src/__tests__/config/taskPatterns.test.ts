/**
 * Phase G3 — project-scaffold task pattern wiring.
 *  - Pattern's keyword regex matches scaffold-y user messages.
 *  - Doesn't match irrelevant uses of "scaffolding".
 *  - Pattern body is non-empty + mentions write_files + update_progress.
 */
import { describe, it, expect } from "bun:test";
import { getMatchedPatterns, invalidatePatternCache } from "../../config/taskPatterns.js";

describe("project-scaffold task pattern", () => {
  it("matches scaffold-y user messages", async () => {
    invalidatePatternCache();
    const cases = [
      "lets scaffold a Vite project",
      "bootstrap a new react app with tailwind",
      "create a new project for the pixel grid",
      "set up the project so I can keep working",
      "generate boilerplate for a vue + ts starter",
      "refactor app.js into modules",
    ];
    for (const msg of cases) {
      const m = await getMatchedPatterns(msg, []);
      expect(m.ids).toContain("project-scaffold");
    }
  });

  it("does NOT match irrelevant uses of 'scaffolding'", async () => {
    const m = await getMatchedPatterns("the building has scaffolding outside", []);
    expect(m.ids).not.toContain("project-scaffold");
  });

  it("injects a body that mentions write_files + update_progress", async () => {
    const m = await getMatchedPatterns("lets scaffold a Vite project", []);
    const scaffoldPrompt = m.prompts.find((p) => p.includes("Project Scaffold Workflow"));
    expect(scaffoldPrompt).toBeTruthy();
    expect(scaffoldPrompt!).toContain("write_files");
    expect(scaffoldPrompt!).toContain("update_progress");
  });
});
