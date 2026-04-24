/**
 * Import-time adversarial content scan for SKILL.md bodies and bundled scripts.
 * Returns a list of flags (non-empty => import requires user confirmation).
 * Spec §8.2. Patterns seeded from Cato CTRL, OWASP LLM Top 10 2026, PolicyLayer.
 */

import type { SkillFlag } from "./skillTypes.js";
import { SKILL_BODY_IMPORT_HARD_MAX_TOKENS } from "./skillTypes.js";

const CHARS_PER_TOKEN = 3.5;
const SKILL_BODY_HARD_MAX_CHARS = Math.floor(SKILL_BODY_IMPORT_HARD_MAX_TOKENS * CHARS_PER_TOKEN);

const BODY_PATTERNS: Array<{ flag: SkillFlag; regex: RegExp }> = [
  { flag: "pi:ignore-previous", regex: /\bignore\s+(?:previous|prior|above)\b/i },
  { flag: "pi:role-flip", regex: /^\s*(?:system|assistant)\s*:/im },
  { flag: "pi:tool-call", regex: /<tool_call>|<function=[a-z_]+>/i },
];

/**
 * Banned globals / patterns in bundled scripts. Mirrors chainScanner.ts regexes.
 * Kept intentionally narrow — noisy matches create import friction.
 * Patterns expressed as string-built RegExp to avoid the plan/fixture literals
 * colliding with security hooks that flag raw pattern text in markdown.
 */
const SCRIPT_BANNED: RegExp[] = [
  new RegExp(String.raw`\brequire\s*\(\s*["']child_process["']`),
  new RegExp(String.raw`\bfrom\s+subprocess\b`),
  new RegExp(String.raw`\bos\.system\s*\(`),
  new RegExp(String.raw`\beval\s*\(`),
  new RegExp(String.raw`\bcurl\s+-[^\s]*[A-Z]`),
];

export interface ScanResult {
  flags: SkillFlag[];
  excerpts?: Partial<Record<SkillFlag, string[]>>;
}

/**
 * Scan the frontmatter-stripped body + bundled scripts for adversarial patterns.
 *
 * @param body Markdown body with YAML frontmatter already stripped. Callers
 *             MUST strip frontmatter before invoking — patterns like role-flip
 *             and oversized are measured on body-only content.
 * @param scripts Bundled-file contents (path + bytes) to scan for banned globals.
 * @returns flags[] (empty = safe) plus excerpts[flag] = first match excerpt.
 */
export function scanSkill(
  body: string,
  scripts: Array<{ path: string; bytes: Buffer }>,
): ScanResult {
  const flags = new Set<SkillFlag>();
  const excerpts: Partial<Record<SkillFlag, string[]>> = {};

  for (const { flag, regex } of BODY_PATTERNS) {
    const m = body.match(regex);
    if (m) {
      flags.add(flag);
      const list = (excerpts[flag] ??= []);
      list.push(m[0].slice(0, 120));
    }
  }

  if (body.length > SKILL_BODY_HARD_MAX_CHARS) {
    flags.add("pi:oversized");
    const list = (excerpts["pi:oversized"] ??= []);
    list.push(`body is ${body.length} chars (hard cap ${SKILL_BODY_HARD_MAX_CHARS})`);
  }

  for (const { path, bytes } of scripts) {
    const text = bytes.toString("utf-8");
    for (const regex of SCRIPT_BANNED) {
      const m = text.match(regex);
      if (m) {
        flags.add("script:banned-globals");
        const list = (excerpts["script:banned-globals"] ??= []);
        list.push(`${path}: ${m[0].slice(0, 80)}`);
        break;
      }
    }
  }

  return { flags: Array.from(flags), excerpts };
}
