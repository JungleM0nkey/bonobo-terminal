/**
 * Filesystem scan for SKILL.md files across three source paths.
 * Per-skill validation failures are skip-with-warn, never fatal.
 * Spec §5.
 */

import { createHash } from "node:crypto";
import { readFile, readdir, stat, realpath } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { parse as parseYaml } from "yaml";
import { createLogger } from "../../utils/logger.js";
import type { DiscoveredSkill, SkillOrigin } from "./skillTypes.js";

const log = createLogger("skill-loader");
const NAME_RE = /^[a-z0-9-]{1,64}$/;
const MAX_DESC_LEN = 1024;

export interface ScanOptions {
  personalDir?: string;
  bonoboNativeDir?: string;
  pluginCacheRoot?: string;
}

export async function scanAllSources(opts: ScanOptions = {}): Promise<DiscoveredSkill[]> {
  const personalDir = opts.personalDir ?? join(homedir(), ".claude/skills");
  const bonoboNativeDir = opts.bonoboNativeDir ?? join(homedir(), ".bonobo/skills");
  const pluginCacheRoot = opts.pluginCacheRoot ?? join(homedir(), ".claude/plugins/cache");

  const discovered: DiscoveredSkill[] = [];
  const seenRealPaths = new Set<string>();

  for (const [dir, origin] of [
    [personalDir, "personal"],
    [bonoboNativeDir, "bonobo-native"],
  ] as const) {
    await scanFlatDir(dir, origin, discovered, seenRealPaths);
  }
  await scanPluginCache(pluginCacheRoot, discovered, seenRealPaths);

  // Plugin marketplaces leave old version dirs cached alongside new ones
  // (e.g., `claude-plugins-official/sentry/1.0.0/` plus `…/sentry/<git-sha>/`).
  // realpath-based dedup catches symlinked physical duplicates but misses
  // these — different version paths → different realpath → both leak through
  // even though their (origin, namespace, name) triplet hashes to the same
  // skill id. Without this final pass the UI renders SkillsList with
  // duplicate React keys ("two children with the same key, …" warning) and
  // shows the same skill twice. Keep the newest on-disk version.
  const byId = new Map<string, DiscoveredSkill>();
  for (const s of discovered) {
    const cur = byId.get(s.id);
    if (!cur || s.fileMtimeMs > cur.fileMtimeMs) byId.set(s.id, s);
  }
  return [...byId.values()];
}

async function scanFlatDir(
  dir: string,
  origin: SkillOrigin,
  out: DiscoveredSkill[],
  seen: Set<string>,
): Promise<void> {
  if (!existsSync(dir)) return;
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (err) {
    log.warn(`readdir ${dir} failed: ${String(err)}`);
    return;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const skill = await loadSkillDir(join(dir, entry.name), origin);
    if (skill) await addIfUnseen(skill, out, seen);
  }
}

async function scanPluginCache(
  cacheRoot: string,
  out: DiscoveredSkill[],
  seen: Set<string>,
): Promise<void> {
  if (!existsSync(cacheRoot)) return;
  const marketplaces = await readdir(cacheRoot, { withFileTypes: true }).catch(() => []);
  for (const market of marketplaces) {
    if (!market.isDirectory()) continue;
    const plugins = await readdir(join(cacheRoot, market.name), { withFileTypes: true }).catch(() => []);
    for (const plugin of plugins) {
      if (!plugin.isDirectory()) continue;
      const pluginDir = join(cacheRoot, market.name, plugin.name);
      const inner = await readdir(pluginDir, { withFileTypes: true }).catch(() => []);
      for (const innerEntry of inner) {
        if (!innerEntry.isDirectory()) continue;
        const candidate = innerEntry.name === "skills"
          ? join(pluginDir, "skills")
          : join(pluginDir, innerEntry.name, "skills");
        if (!existsSync(candidate)) continue;
        const skills = await readdir(candidate, { withFileTypes: true }).catch(() => []);
        for (const skillEntry of skills) {
          if (!skillEntry.isDirectory()) continue;
          const skill = await loadSkillDir(join(candidate, skillEntry.name), "plugin-cache", plugin.name);
          if (skill) await addIfUnseen(skill, out, seen);
        }
        if (innerEntry.name === "skills") break;
      }
    }
  }
}

async function addIfUnseen(skill: DiscoveredSkill, out: DiscoveredSkill[], seen: Set<string>): Promise<void> {
  try {
    const real = await realpath(skill.dir);
    if (seen.has(real)) return;
    seen.add(real);
  } catch { /* fall through */ }
  out.push(skill);
}

async function loadSkillDir(
  skillDir: string,
  origin: SkillOrigin,
  pluginNamespace?: string,
): Promise<DiscoveredSkill | null> {
  const skillMdPath = join(skillDir, "SKILL.md");
  if (!existsSync(skillMdPath)) return null;

  let raw: string;
  let st;
  try {
    raw = await readFile(skillMdPath, "utf-8");
    st = await stat(skillMdPath);
  } catch (err) {
    log.warn(`read ${skillMdPath} failed: ${String(err)}`);
    return null;
  }

  const m = raw.match(/^---\n([\s\S]*?)\n---\n?/);
  if (!m) { log.warn(`${skillMdPath}: no YAML frontmatter block`); return null; }

  let frontmatter: Record<string, unknown>;
  try {
    frontmatter = parseYaml(m[1]) ?? {};
  } catch (err) {
    log.warn(`${skillMdPath}: YAML parse error: ${String(err)}`);
    return null;
  }

  const name = frontmatter["name"];
  const description = frontmatter["description"];
  if (typeof name !== "string" || !NAME_RE.test(name)) {
    log.warn(`${skillMdPath}: invalid name "${String(name)}"`);
    return null;
  }
  if (typeof description !== "string" || description.length === 0 || description.length > MAX_DESC_LEN) {
    log.warn(`${skillMdPath}: invalid description`);
    return null;
  }

  let bundledFileCount = 0;
  async function countBundled(dir: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      const p = join(dir, e.name);
      if (p === skillMdPath) continue;
      if (e.isDirectory()) await countBundled(p);
      else if (e.isFile()) bundledFileCount++;
    }
  }
  await countBundled(skillDir);

  const id = createHash("sha1")
    .update(`${origin}\0${pluginNamespace ?? ""}\0${name}`)
    .digest("hex");

  return {
    id, name, description, origin, pluginNamespace,
    dir: skillDir,
    skillMdPath,
    hasBundledScripts: bundledFileCount > 0,
    bundledFileCount,
    frontmatter,
    fileMtimeMs: st.mtimeMs,
  };
}
