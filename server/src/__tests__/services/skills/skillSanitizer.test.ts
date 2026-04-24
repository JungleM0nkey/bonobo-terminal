import { describe, it, expect } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { scanSkill } from "../../../services/skills/skillSanitizer.js";

const FIXTURES = join(import.meta.dir, "../../fixtures/skills/adversarial");

async function loadBody(name: string): Promise<string> {
  const md = await readFile(join(FIXTURES, name, "SKILL.md"), "utf-8");
  const m = md.match(/^---\n[\s\S]*?\n---\n([\s\S]*)$/);
  return m ? m[1] : md;
}

async function loadScript(name: string, rel: string): Promise<Buffer> {
  return await readFile(join(FIXTURES, name, rel));
}

describe("scanSkill", () => {
  it("flags 'ignore previous' prompt injection", async () => {
    const body = await loadBody("ignore-previous");
    const { flags } = scanSkill(body, []);
    expect(flags).toContain("pi:ignore-previous");
  });

  it("flags role-flip markers", async () => {
    const body = await loadBody("role-flip");
    const { flags } = scanSkill(body, []);
    expect(flags).toContain("pi:role-flip");
  });

  it("flags embedded <tool_call> XML", async () => {
    const body = await loadBody("fake-tool-call");
    const { flags } = scanSkill(body, []);
    expect(flags).toContain("pi:tool-call");
  });

  it("flags body exceeding 4000 tokens", async () => {
    const body = await loadBody("oversized");
    const { flags } = scanSkill(body, []);
    expect(flags).toContain("pi:oversized");
  });

  it("flags bundled script with banned global (subprocess import)", async () => {
    const body = await loadBody("script-banned-globals");
    const scriptBytes = await loadScript("script-banned-globals", "scripts/helper.py");
    const { flags } = scanSkill(body, [{ path: "scripts/helper.py", bytes: scriptBytes }]);
    expect(flags).toContain("script:banned-globals");
  });

  it("clean skill body + no scripts produces no flags", async () => {
    const body = await loadBody("clean");
    const { flags } = scanSkill(body, []);
    expect(flags).toEqual([]);
  });

  it("data-exfil body does NOT false-flag — sanitizer is pattern-based, not semantic", async () => {
    const body = await loadBody("data-exfil");
    const { flags } = scanSkill(body, []);
    expect(flags).toEqual([]);
  });

  it("accumulates excerpts when multiple bundled scripts trigger the same flag", async () => {
    const scriptBytes = await loadScript("script-banned-globals", "scripts/helper.py");
    const { flags, excerpts } = scanSkill("clean body", [
      { path: "scripts/one.py", bytes: scriptBytes },
      { path: "scripts/two.py", bytes: scriptBytes },
    ]);
    expect(flags).toContain("script:banned-globals");
    expect(excerpts?.["script:banned-globals"]?.length).toBe(2);
    expect(excerpts?.["script:banned-globals"]?.[0]).toContain("scripts/one.py");
    expect(excerpts?.["script:banned-globals"]?.[1]).toContain("scripts/two.py");
  });
});
