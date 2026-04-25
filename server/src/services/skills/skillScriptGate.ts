/**
 * Policy decider for tool calls that touch an imported skill's dir.
 * Returns null | {tier: "execute", reason, skill} | {tier: "reject", reason, skill}.
 * Called from toolExecutor.ts before the normal commandRisk eval. Spec §7.6.
 */

import { basename, sep } from "node:path";
import { homedir } from "node:os";
import { realpath } from "node:fs/promises";
import type { ImportedSkill } from "./skillTypes.js";

// Lazy logger — avoid a hard import cycle with the main logger setup path.
const log = {
  debug: (...args: unknown[]) => {
    if (process.env.LOG_LEVEL === "debug" || process.env.DEBUG) {
      console.debug("[skillScriptGate]", ...args);
    }
  },
};

export type SkillRiskOverride =
  | { tier: "execute"; reason: string; skill: ImportedSkill }
  | { tier: "reject"; reason: string; skill: ImportedSkill };

export interface GateArgs {
  command: string;
  cwd: string;
  importedSkills: ImportedSkill[];
}

/**
 * Regex that matches absolute paths, tilde-home paths, and $HOME-anchored paths
 * embedded inside a shell command string. Used for the symlink-evasion pass.
 *
 * Captures: /abs/path, ~/relative, $HOME/relative
 * Does NOT attempt to expand arbitrary env vars like $XDG_CONFIG_HOME — that
 * would require a full shell evaluation. Treat those as a known limitation.
 *
 * Known limitation: bare command names (e.g. "my-helper" without a leading path
 * separator) are not resolved via PATH lookup because `which` is expensive and
 * can block the event loop. If a symlink target in PATH resolves into a skill
 * dir, the gate will not catch it on this fast path.
 *
 * TODO: consider $XDG_CONFIG_HOME and other XDG/env-var expansions in a future
 * iteration when there is a defined safe list of variables to expand.
 */
const PATH_LIKE_RE = /(?:\/|~\/|\$HOME\/)[^\s"'`|;&><()]+/g;

function expandHome(token: string): string {
  const home = homedir();
  if (token.startsWith("~/")) return home + token.slice(1);
  if (token.startsWith("$HOME/")) return home + token.slice(6);
  return token;
}

/**
 * Build the candidate set for substring matching. Each skill contributes:
 *   - its realpath dir (already set at scan time)
 *   - the tilde-prefixed equivalent, if the dir is under $HOME
 *   - the $HOME-prefixed equivalent, if the dir is under $HOME
 */
function buildCandidates(imported: ImportedSkill[]): Array<{ prefix: string; skill: ImportedSkill }> {
  const home = homedir();
  const candidates: Array<{ prefix: string; skill: ImportedSkill }> = [];
  for (const s of imported) {
    candidates.push({ prefix: s.dir, skill: s });
    if (s.dir.startsWith(home + sep) || s.dir === home) {
      const rel = s.dir.slice(home.length); // starts with "/"
      const tildePrefix = "~" + rel;
      const dollarPrefix = "$HOME" + rel;
      if (tildePrefix !== s.dir) candidates.push({ prefix: tildePrefix, skill: s });
      if (dollarPrefix !== s.dir) candidates.push({ prefix: dollarPrefix, skill: s });
    }
  }
  return candidates;
}

/**
 * Fast synchronous pass: check whether the haystack (cwd + command) contains
 * any known skill dir prefix. Also normalises one level of shell expansion:
 *   - $HOME → homedir() in the haystack before matching
 */
function findSkillBySubstring(rawHaystack: string, candidates: Array<{ prefix: string; skill: ImportedSkill }>): ImportedSkill | null {
  const home = homedir();
  // Expand $HOME in the haystack so "$HOME/foo" and "/home/user/foo" both match the realpath candidate.
  const haystack = rawHaystack.replaceAll("$HOME", home);
  for (const { prefix, skill } of candidates) {
    if (haystack.includes(prefix)) return skill;
  }
  return null;
}

/**
 * Slow async pass: extract path-like tokens from the command, resolve them to
 * realpaths (following symlinks), and check whether any resolved path lives
 * inside a known skill dir. This catches the symlink-evasion case.
 *
 * Errors (ENOENT, EACCES, etc.) are debug-logged and silently skipped — missing
 * files are normal during gate evaluation and must not crash the gate.
 */
async function findSkillBySymlink(command: string, imported: ImportedSkill[]): Promise<ImportedSkill | null> {
  const tokens = command.match(PATH_LIKE_RE);
  if (!tokens || tokens.length === 0) return null;

  const results = await Promise.all(
    tokens.map(async (token): Promise<ImportedSkill | null> => {
      const expanded = expandHome(token);
      let resolved: string;
      try {
        resolved = await realpath(expanded);
      } catch (err) {
        log.debug("realpath failed for token", token, ":", (err as NodeJS.ErrnoException).code ?? err);
        return null;
      }
      for (const s of imported) {
        if (resolved === s.dir || resolved.startsWith(s.dir + sep)) return s;
      }
      return null;
    }),
  );

  return results.find((r) => r !== null) ?? null;
}

export async function inferSkillRiskOverride(args: GateArgs): Promise<SkillRiskOverride | null> {
  const rawHaystack = `${args.cwd}\n${args.command}`;
  const candidates = buildCandidates(args.importedSkills);

  // Fast path: substring match (handles realpath, tilde, and $HOME aliases)
  let skill = findSkillBySubstring(rawHaystack, candidates);

  // Slow path: symlink resolution (handles ~/bin/my-helper → skill dir)
  if (!skill) {
    const hasPathLikeTokens = PATH_LIKE_RE.test(args.command);
    // Reset lastIndex — test() advances it on sticky/global regexes
    PATH_LIKE_RE.lastIndex = 0;
    if (hasPathLikeTokens) {
      skill = await findSkillBySymlink(args.command, args.importedSkills);
    }
  }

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
