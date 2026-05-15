import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, copyFileSync } from "node:fs";
import { join } from "node:path";
import { SERVER_DATA_DIR } from "./paths.js";
import { createLogger } from "../utils/logger.js";
import { setOverridesFor, setActivePresetId } from "./presetOverrides.js";
import { setProxyUrl } from "./proxyConfig.js";
import { setActiveVideoModel } from "./videoModels.js";
import { saveLegacyAgentModelOverride } from "../services/agents/legacyAgentBindings.js";
import { saveAll as saveAllApiKeys } from "../services/apiKeyStore.js";

const log = createLogger("config-profiles");

const PROFILES_PATH = join(SERVER_DATA_DIR, "config-profiles.json");

export interface FrontendSettings {
  terminalTheme?: string;
  terminalFontSize?: number;
  codeWordWrap?: boolean;
  hiddenTabs?: string[];
}

export interface InferenceSettings {
  globalOverrides?: Record<string, unknown>;
  presetOverrides?: Record<string, unknown>;
  activePresetId?: string | null;
}

export interface VpnProxySettings {
  proxyUrl?: string;
}

export interface VideoModelSettings {
  modelId?: string;
}

export interface ExternalSource {
  id: string;
  name: string;
  type: string;
  enabled?: boolean;
  url?: string;
  config?: Record<string, unknown>;
}

export interface InfrastructureServer {
  id: string;
  name: string;
  type?: string;
  url?: string;
  host?: string;
  enabled?: boolean;
}

export interface Profile {
  name: string;
  description?: string;
  createdAt: string;
  updatedAt: string;
  frontend?: FrontendSettings;
  inference?: InferenceSettings;
  vpnProxy?: VpnProxySettings;
  apiKeys?: Record<string, string>;
  videoModel?: VideoModelSettings;
  agents?: Record<string, string>;
  builtinTools?: string[];
  /** Per-MCP-tool DISABLED list as `serverName::toolName` keys — mirrors
   *  the shape of `builtinTools`. Empty array = all MCP tools enabled. */
  mcpToolsDisabled?: string[];
  externalSources?: ExternalSource[];
  infrastructure?: InfrastructureServer[];
}

export interface ConfigProfilesData {
  profiles: Record<string, Profile>;
  _activeProfileId: string | null;
  _defaultProfileId: string | null;
}

export interface ApplyResult {
  frontend?: FrontendSettings;
  builtinTools?: string[];
  mcpToolsDisabled?: string[];
  externalSources?: ExternalSource[];
  infrastructure?: InfrastructureServer[];
  errors: Array<{ field: string; message: string }>;
}

const PROFILE_ID_RE = /^[a-zA-Z0-9_-]+$/;

function isValidProfileId(id: string): boolean {
  return PROFILE_ID_RE.test(id);
}

function ensureDataDir(): void {
  if (!existsSync(SERVER_DATA_DIR)) {
    mkdirSync(SERVER_DATA_DIR, { recursive: true });
  }
}

function loadFromDisk(): ConfigProfilesData {
  if (existsSync(PROFILES_PATH)) {
    try {
      const raw = readFileSync(PROFILES_PATH, "utf-8");
      const parsed = JSON.parse(raw);
      if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as ConfigProfilesData;
      }
      log.warn("config-profiles.json contains unexpected shape — ignoring");
    } catch (err) {
      log.warn(`config-profiles.json is corrupt, using defaults: ${err}`);
    }
  }
  return { profiles: {}, _activeProfileId: null, _defaultProfileId: null };
}

function saveToDisk(data: ConfigProfilesData): void {
  ensureDataDir();
  const tmpPath = `${PROFILES_PATH}.tmp`;
  const bakPath = `${PROFILES_PATH}.bak`;
  const serialized = JSON.stringify(data, null, 2);
  writeFileSync(tmpPath, serialized, "utf-8");
  if (existsSync(PROFILES_PATH)) {
    try { copyFileSync(PROFILES_PATH, bakPath); } catch { /* non-fatal */ }
  }
  renameSync(tmpPath, PROFILES_PATH);
  log.info(`Saved config profiles (${Object.keys(data.profiles).length} profiles)`);
}

export class ConfigProfiles {
  static CACHE: ConfigProfilesData | null = null;

  static load(): ConfigProfilesData {
    if (ConfigProfiles.CACHE) return ConfigProfiles.CACHE;
    ConfigProfiles.CACHE = loadFromDisk();
    return ConfigProfiles.CACHE;
  }

  static save(data: ConfigProfilesData): void {
    saveToDisk(data);
    ConfigProfiles.CACHE = data;
  }

  static getProfile(id: string): Profile | null {
    const data = this.load();
    return data.profiles[id] ?? null;
  }

  static createProfile(id: string, data: Omit<Profile, "createdAt" | "updatedAt">): Profile {
    if (!isValidProfileId(id)) {
      throw new Error(`Invalid profile ID: "${id}" — only [a-zA-Z0-9_-]+ allowed`);
    }
    const current = this.load();
    if (current.profiles[id]) {
      throw new Error(`Profile "${id}" already exists`);
    }
    const now = new Date().toISOString();
    const profile: Profile = {
      ...data,
      createdAt: now,
      updatedAt: now,
    };
    current.profiles[id] = profile;
    this.save(current);
    return profile;
  }

  static updateProfile(id: string, patch: Partial<Profile>): Profile | null {
    const current = this.load();
    const existing = current.profiles[id];
    if (!existing) return null;
    const updated: Profile = {
      ...existing,
      ...patch,
      createdAt: existing.createdAt,
      updatedAt: new Date().toISOString(),
    };
    if (patch.frontend && existing.frontend) {
      updated.frontend = { ...existing.frontend, ...patch.frontend };
    }
    if (patch.inference && existing.inference) {
      updated.inference = { ...existing.inference, ...patch.inference };
    }
    if (patch.vpnProxy && existing.vpnProxy) {
      updated.vpnProxy = { ...existing.vpnProxy, ...patch.vpnProxy };
    }
    if (patch.videoModel && existing.videoModel) {
      updated.videoModel = { ...existing.videoModel, ...patch.videoModel };
    }
    current.profiles[id] = updated;
    this.save(current);
    return updated;
  }

  static deleteProfile(id: string): boolean {
    const current = this.load();
    if (!current.profiles[id]) return false;
    delete current.profiles[id];
    if (current._activeProfileId === id) current._activeProfileId = null;
    if (current._defaultProfileId === id) current._defaultProfileId = null;
    this.save(current);
    return true;
  }

  static getActiveProfileId(): string | null {
    return this.load()._activeProfileId;
  }

  static setActiveProfileId(id: string | null): void {
    const current = this.load();
    current._activeProfileId = id;
    this.save(current);
  }

  static getDefaultProfileId(): string | null {
    return this.load()._defaultProfileId;
  }

  static setDefaultProfileId(id: string | null): void {
    const current = this.load();
    current._defaultProfileId = id;
    this.save(current);
  }

  static listProfiles(): Array<{ id: string; name: string; description?: string; createdAt: string; updatedAt: string }> {
    const data = this.load();
    return Object.entries(data.profiles).map(([id, p]) => ({
      id,
      name: p.name,
      description: p.description,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
    }));
  }

  static invalidateCache(): void {
    ConfigProfiles.CACHE = null;
  }

  static applyProfile(id: string): ApplyResult {
    const profile = this.getProfile(id);
    if (!profile) {
      throw new Error(`Profile "${id}" not found`);
    }

    const errors: Array<{ field: string; message: string }> = [];

    if (profile.apiKeys) {
      try {
        saveAllApiKeys(profile.apiKeys);
      } catch (err) {
        errors.push({ field: "apiKeys", message: String(err) });
      }
    }

    if (profile.inference) {
      try {
        if (profile.inference.globalOverrides) {
          setOverridesFor("_global", profile.inference.globalOverrides as Record<string, unknown>);
        }
        for (const [presetId, overrides] of Object.entries(profile.inference.presetOverrides ?? {})) {
          setOverridesFor(presetId, overrides as Record<string, unknown>);
        }
        if (profile.inference.activePresetId) {
          setActivePresetId(profile.inference.activePresetId);
        }
      } catch (err) {
        errors.push({ field: "inference", message: String(err) });
      }
    }

    if (profile.vpnProxy?.proxyUrl) {
      try {
        setProxyUrl(profile.vpnProxy.proxyUrl);
      } catch (err) {
        errors.push({ field: "vpnProxy", message: String(err) });
      }
    }

    if (profile.videoModel?.modelId) {
      try {
        setActiveVideoModel(profile.videoModel.modelId);
      } catch (err) {
        errors.push({ field: "videoModel", message: String(err) });
      }
    }

    if (profile.agents) {
      for (const [agentId, model] of Object.entries(profile.agents)) {
        try {
          saveLegacyAgentModelOverride(agentId, model);
        } catch (err) {
          errors.push({ field: `agent:${agentId}`, message: String(err) });
        }
      }
    }

    return {
      frontend: profile.frontend,
      builtinTools: profile.builtinTools,
      mcpToolsDisabled: profile.mcpToolsDisabled,
      externalSources: profile.externalSources,
      infrastructure: profile.infrastructure,
      errors,
    };
  }
}
