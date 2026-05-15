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

/** Slugify a service name for use as a synthetic providerId when no real
 *  provider mapping exists. Keeps unmapped services discoverable by
 *  diagnostic consumers (systemInfo, generateNetworkDiagram) without
 *  causing capability resolution to ever pick them — no binding will ever
 *  point at one of these synthetic ids. */
function syntheticProviderId(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/\([^)]*\)/g, "")
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug ? `diagnostic:${slug}` : "diagnostic:unknown";
}

interface LegacyService {
  name: string;
  port: number;
  protocol?: string;
  healthPath?: string;
  apiSpecPath?: string;
  apiLabel?: string;
}
interface LegacyHost {
  id: string;
  label: string;
  hostname: string;
  role?: string;
  os?: string;
  hardware?: string;
  services: LegacyService[];
}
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
      const providerId = NAME_TO_PROVIDER[s.name] ?? syntheticProviderId(s.name);
      services.push({
        providerId,
        port: s.port,
        enabled: true,
        auth: null,
        displayName: s.name,
        healthPath: s.healthPath,
        apiSpecPath: s.apiSpecPath,
        apiLabel: s.apiLabel,
        protocol: s.protocol,
      });
    }
    // Non-local ids stay bare (e.g. "melmbox", "raidbox") to align with the
    // Phase-F resolvers (resolveMelmboxHostname, getLtxSshAlias) that look
    // up by bare id. Local maps to HOST_LOCAL_ID for consistency with
    // seedHostLocal.
    const id = legacy.id === "local" ? HOST_LOCAL_ID : legacy.id;
    const host: Host = {
      id,
      label: legacy.label,
      hostname: legacy.hostname,
      role: legacy.role,
      os: legacy.os,
      hardware: legacy.hardware,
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
