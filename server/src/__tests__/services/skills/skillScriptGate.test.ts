import { describe, it, expect, afterAll } from "bun:test";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import * as path from "node:path";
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

// ---------------------------------------------------------------------------
// Fixture for tilde / $HOME / symlink tests — anchored under homedir() so
// tilde expansion actually resolves correctly.
// ---------------------------------------------------------------------------
const FIXTURE_ID = `test-skills-gate-${process.pid}`;
const FIXTURE_ROOT = path.join(homedir(), FIXTURE_ID, "skills", "foo");
const FIXTURE_SCRIPT = path.join(FIXTURE_ROOT, "scripts", "x.py");
const SYMLINK_TARGET = FIXTURE_SCRIPT;
const SYMLINK_PATH = path.join(homedir(), FIXTURE_ID, "link-to-x");

// Set up fixture dirs and files before tests run.
// (Bun runs describe-level setup at module load time; mkdirSync here is fine
// because it executes before any it() body.)
mkdirSync(path.join(FIXTURE_ROOT, "scripts"), { recursive: true });
writeFileSync(FIXTURE_SCRIPT, "# placeholder");
symlinkSync(SYMLINK_TARGET, SYMLINK_PATH);

afterAll(() => {
  // Clean up the homedir-anchored fixture to avoid leaving debris.
  try {
    rmSync(path.join(homedir(), FIXTURE_ID), { recursive: true, force: true });
  } catch {
    // best-effort
  }
});

// ---------------------------------------------------------------------------

describe("inferSkillRiskOverride", () => {
  it("forces 'execute' tier when command references skill dir with allowBundledScripts=false", async () => {
    const skill = mk({ allowBundledScripts: false });
    const override = await inferSkillRiskOverride({
      command: "python /home/user/.claude/skills/my-skill/scripts/helper.py",
      cwd: "/tmp",
      importedSkills: [skill],
    });
    expect(override).toMatchObject({ tier: "execute", reason: expect.stringContaining("my-skill") });
  });

  it("returns null when allowBundledScripts=true", async () => {
    const skill = mk({ allowBundledScripts: true });
    const override = await inferSkillRiskOverride({
      command: "python /home/user/.claude/skills/my-skill/scripts/helper.py",
      cwd: "/tmp",
      importedSkills: [skill],
    });
    expect(override).toBeNull();
  });

  it("returns 'reject' for broken or pendingReview skills", async () => {
    const broken = mk({ broken: true });
    expect(
      await inferSkillRiskOverride({
        command: "ls /home/user/.claude/skills/my-skill",
        cwd: "/tmp",
        importedSkills: [broken],
      }),
    ).toMatchObject({ tier: "reject" });

    const pending = mk({ pendingReview: true });
    expect(
      await inferSkillRiskOverride({
        command: "ls /home/user/.claude/skills/my-skill",
        cwd: "/tmp",
        importedSkills: [pending],
      }),
    ).toMatchObject({ tier: "reject" });
  });

  it("returns null when no imported skill dir appears in the command", async () => {
    const skill = mk({});
    expect(
      await inferSkillRiskOverride({
        command: "ls /tmp",
        cwd: "/tmp",
        importedSkills: [skill],
      }),
    ).toBeNull();
  });

  it("checks cwd for skill dir references", async () => {
    const skill = mk({ allowBundledScripts: false });
    expect(
      await inferSkillRiskOverride({
        command: "./helper.py",
        cwd: "/home/user/.claude/skills/my-skill/scripts",
        importedSkills: [skill],
      }),
    ).toMatchObject({ tier: "execute" });
  });

  // -------------------------------------------------------------------------
  // New hardening tests (M1)
  // -------------------------------------------------------------------------

  it("tilde path matches: gate triggers when command uses ~/... alias for a skill dir", async () => {
    const skill: ImportedSkill = {
      id: "fixture-tilde", origin: "personal", name: "foo",
      dir: FIXTURE_ROOT,
      enabled: true, allowBundledScripts: false, importedAt: 0,
      bundleHash: "h", embeddingVersion: 1,
    };

    // Command uses literal tilde — NOT the expanded absolute path.
    const tildeCmd = `python ~/${FIXTURE_ID}/skills/foo/scripts/x.py`;
    const override = await inferSkillRiskOverride({
      command: tildeCmd,
      cwd: "/tmp",
      importedSkills: [skill],
    });
    expect(override).toMatchObject({ tier: "execute", reason: expect.stringContaining("foo") });
  });

  it("$HOME path matches: gate triggers when command uses $HOME/... for a skill dir", async () => {
    const skill: ImportedSkill = {
      id: "fixture-dollarHOME", origin: "personal", name: "foo",
      dir: FIXTURE_ROOT,
      enabled: true, allowBundledScripts: false, importedAt: 0,
      bundleHash: "h", embeddingVersion: 1,
    };

    const dollarCmd = `python $HOME/${FIXTURE_ID}/skills/foo/scripts/x.py`;
    const override = await inferSkillRiskOverride({
      command: dollarCmd,
      cwd: "/tmp",
      importedSkills: [skill],
    });
    expect(override).toMatchObject({ tier: "execute", reason: expect.stringContaining("foo") });
  });

  it("symlink evasion: gate resolves symlink and matches the underlying skill dir", async () => {
    const skill: ImportedSkill = {
      id: "fixture-symlink", origin: "personal", name: "foo",
      dir: FIXTURE_ROOT,
      enabled: true, allowBundledScripts: false, importedAt: 0,
      bundleHash: "h", embeddingVersion: 1,
    };

    // Command references only the symlink path — no skill dir substring visible.
    const symlinkCmd = `python ${SYMLINK_PATH}`;
    const override = await inferSkillRiskOverride({
      command: symlinkCmd,
      cwd: "/tmp",
      importedSkills: [skill],
    });
    expect(override).toMatchObject({ tier: "execute", reason: expect.stringContaining("foo") });
  });
});
