import { describe, it, expect } from "bun:test";
import type { ImportedSkill } from "../../../services/skills/skillTypes.js";
import { inferSkillRiskOverride } from "../../../services/skills/skillScriptGate.js";

function mk(overrides: Partial<ImportedSkill>): ImportedSkill {
  return {
    id: "a", origin: "personal", name: "a",
    dir: "/home/user/.claude/skills/my-skill",
    enabled: true, allowBundledScripts: false, importedAt: 0,
    bundleHash: "h", embeddingVersion: 1, ...overrides,
  };
}

describe("inferSkillRiskOverride", () => {
  it("forces 'execute' tier when command references skill dir with allowBundledScripts=false", () => {
    const skill = mk({ allowBundledScripts: false });
    const override = inferSkillRiskOverride({
      command: "python /home/user/.claude/skills/my-skill/scripts/helper.py",
      cwd: "/tmp",
      importedSkills: [skill],
    });
    expect(override).toMatchObject({ tier: "execute", reason: expect.stringContaining("my-skill") });
  });

  it("returns null when allowBundledScripts=true", () => {
    const skill = mk({ allowBundledScripts: true });
    const override = inferSkillRiskOverride({
      command: "python /home/user/.claude/skills/my-skill/scripts/helper.py",
      cwd: "/tmp",
      importedSkills: [skill],
    });
    expect(override).toBeNull();
  });

  it("returns 'reject' for broken or pendingReview skills", () => {
    const broken = mk({ broken: true });
    expect(
      inferSkillRiskOverride({
        command: "ls /home/user/.claude/skills/my-skill",
        cwd: "/tmp",
        importedSkills: [broken],
      }),
    ).toMatchObject({ tier: "reject" });

    const pending = mk({ pendingReview: true });
    expect(
      inferSkillRiskOverride({
        command: "ls /home/user/.claude/skills/my-skill",
        cwd: "/tmp",
        importedSkills: [pending],
      }),
    ).toMatchObject({ tier: "reject" });
  });

  it("returns null when no imported skill dir appears in the command", () => {
    const skill = mk({});
    expect(
      inferSkillRiskOverride({
        command: "ls /tmp",
        cwd: "/tmp",
        importedSkills: [skill],
      }),
    ).toBeNull();
  });

  it("checks cwd for skill dir references", () => {
    const skill = mk({ allowBundledScripts: false });
    expect(
      inferSkillRiskOverride({
        command: "./helper.py",
        cwd: "/home/user/.claude/skills/my-skill/scripts",
        importedSkills: [skill],
      }),
    ).toMatchObject({ tier: "execute" });
  });
});
