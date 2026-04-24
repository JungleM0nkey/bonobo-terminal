/**
 * Policy decider for tool calls that touch an imported skill's dir.
 * Returns null | {tier: "execute", reason, skill} | {tier: "reject", reason, skill}.
 * Called from toolExecutor.ts before the normal commandRisk eval. Spec §7.6.
 */

import { basename } from "node:path";
import type { ImportedSkill } from "./skillTypes.js";

export type SkillRiskOverride =
  | { tier: "execute"; reason: string; skill: ImportedSkill }
  | { tier: "reject"; reason: string; skill: ImportedSkill };

export interface GateArgs {
  command: string;
  cwd: string;
  importedSkills: ImportedSkill[];
}

function findSkillByPath(text: string, imported: ImportedSkill[]): ImportedSkill | null {
  for (const s of imported) if (text.includes(s.dir)) return s;
  return null;
}

export function inferSkillRiskOverride(args: GateArgs): SkillRiskOverride | null {
  const haystack = `${args.cwd}\n${args.command}`;
  const skill = findSkillByPath(haystack, args.importedSkills);
  if (!skill) return null;

  const dirName = basename(skill.dir);

  if (skill.broken) {
    return { tier: "reject", reason: `skill "${dirName}" is broken (source unavailable)`, skill };
  }
  if (skill.pendingReview) {
    return { tier: "reject", reason: `skill "${dirName}" pending review after drift`, skill };
  }
  if (!skill.allowBundledScripts) {
    return {
      tier: "execute",
      reason: `running script from skill "${dirName}" (scripts not yet trusted)`,
      skill,
    };
  }
  return null;
}
