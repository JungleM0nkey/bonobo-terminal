/**
 * Shared types for the SKILL.md consumption loader.
 * Spec: docs/superpowers/specs/2026-04-24-skill-md-consumption-loader-design.md
 */

export type SkillOrigin = "personal" | "bonobo-native" | "plugin-cache";

export type SkillFlag =
  | "pi:ignore-previous"
  | "pi:role-flip"
  | "pi:tool-call"
  | "pi:oversized"
  | "script:banned-globals";

export interface DiscoveredSkill {
  /** sha1(origin + pluginNamespace + name) — stable across rescans */
  id: string;
  name: string;
  description: string;
  origin: SkillOrigin;
  pluginNamespace?: string;
  /** absolute path to the skill directory (substituted for ${CLAUDE_SKILL_DIR}) */
  dir: string;
  skillMdPath: string;
  hasBundledScripts: boolean;
  bundledFileCount: number;
  /** full raw frontmatter (when_to_use, allowed-tools, etc.) — used only for UI display */
  frontmatter: Record<string, unknown>;
  fileMtimeMs: number;
}

export interface ImportedSkill {
  id: string;
  origin: SkillOrigin;
  pluginNamespace?: string;
  name: string;
  dir: string;
  enabled: boolean;
  allowBundledScripts: boolean;
  importedAt: number;
  lastUsedAt?: number;
  /** sha256 over full SKILL.md + sorted(relPath:bytes) of every file under dir/ except SKILL.md */
  bundleHash: string;
  embeddingVersion: number;
  /** Set when bundleHash drift is detected. Excluded from retrieval until UI re-approval. */
  pendingReview?: boolean;
  /** Set when skill.dir no longer exists on disk. Excluded from retrieval. */
  broken?: boolean;
}

/**
 * Bump when embedding model, description-expansion strategy, or hashing scheme changes.
 * At server boot, imported skills with a lower embeddingVersion are re-embedded in the
 * background (non-blocking).
 */
export const CURRENT_EMBEDDING_VERSION = 1;

/** Per-skill body cap after frontmatter strip. Bodies exceeding this are tail-truncated. */
export const SKILL_BODY_MAX_TOKENS = 600;
export const SKILL_BODY_MAX_CHARS = Math.floor(SKILL_BODY_MAX_TOKENS * 3.5);

/** Hard cap for SKILL.md body at import time (sanitizer flag trigger). Measured in tokens. */
export const SKILL_BODY_IMPORT_HARD_MAX_TOKENS = 4000;

/** Max total bundle size per skill (sum of file sizes under dir/). Exceeding = broken. */
export const SKILL_BUNDLE_MAX_BYTES = 10 * 1024 * 1024; // 10MB
