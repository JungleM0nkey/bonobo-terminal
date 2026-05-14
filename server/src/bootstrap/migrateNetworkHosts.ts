import { existsSync, renameSync, readFileSync } from "node:fs";
import { createLogger } from "../utils/logger.js";
import type { HostStore } from "../services/hosts/hostStore.js";
import type { Host, HostService } from "../services/hosts/types.js";
import { HOST_LOCAL_ID } from "../services/hosts/seedHostLocal.js";

const log = createLogger("caps:migration");

const NAME_TO_PROVIDER: Record<string, string> = {
  "Ollama": "ollama",
  "Ollama (local)": "ollama",
  "Qdrant": "qdrant",
  "Meilisearch": "meilisearch",
  "Crawl4AI": "crawl4ai",
  "ComfyUI (LTX-Video)": "comfyui",
  "ComfyUI": "comfyui",
  "MeTube": "metube",
};

interface LegacyService { name: string; port: number; }
interface LegacyHost { id: string; label: string; hostname: string; role?: string; services: LegacyService[]; }
interface LegacyRegistry { hosts: LegacyHost[]; }

/**
 * One-shot migration: translate legacy `data/network-hosts.json` into the
 * Phase A host store. Idempotent — short-circuits when:
 *   - hosts.json is non-empty (already migrated OR populated by env-bootstrap)
 *   - network-hosts.json doesn't exist
 *
 * On success, renames network-hosts.json → network-hosts.legacy.json so
 * the migration doesn't fire again and operators have a rollback path.
 */
export function migrateNetworkHosts(
  hosts: HostStore,
  legacyPath: string,
  now: () => string = () => new Date().toISOString(),
): void {
  if (hosts.list().length > 0) return;
  if (!existsSync(legacyPath)) return;

  let parsed: LegacyRegistry;
  try {
    parsed = JSON.parse(readFileSync(legacyPath, "utf-8")) as LegacyRegistry;
  } catch (err) {
    log.warn(`Failed to parse ${legacyPath}: ${(err as Error).message}`);
    return;
  }
  if (!parsed.hosts || !Array.isArray(parsed.hosts)) {
    log.warn(`${legacyPath} has no hosts array; skipping migration`);
    return;
  }

  let migratedCount = 0;
  for (const legacy of parsed.hosts) {
    const services: HostService[] = [];
    for (const s of legacy.services ?? []) {
      const providerId = NAME_TO_PROVIDER[s.name];
      if (!providerId) {
        log.debug(`Skipping legacy service "${s.name}" (no provider mapping)`);
        continue;
      }
      services.push({
        providerId,
        port: s.port,
        enabled: true,
        auth: null,
      });
    }
    const id = legacy.id === "local" ? HOST_LOCAL_ID : `host_${legacy.id}`;
    const host: Host = {
      id,
      label: legacy.label,
      hostname: legacy.hostname,
      createdAt: now(),
      bootstrappedFromEnv: false,
      services,
    };
    hosts.upsert(host);
    migratedCount++;
  }

  // Rename to .legacy.json so we don't fire again
  const legacyArchive = legacyPath.replace(/\.json$/, ".legacy.json");
  try {
    renameSync(legacyPath, legacyArchive);
    log.info(`Migrated ${migratedCount} hosts from network-hosts.json; renamed to ${legacyArchive}`);
  } catch (err) {
    log.warn(`Migration succeeded but failed to rename legacy file: ${(err as Error).message}`);
  }
}
