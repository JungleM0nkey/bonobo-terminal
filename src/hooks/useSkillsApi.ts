import { useState, useCallback } from "react";

export type SkillOrigin = "personal" | "bonobo-native" | "plugin-cache";

export interface DiscoveredSkill {
  id: string;
  name: string;
  description: string;
  origin: SkillOrigin;
  pluginNamespace?: string;
  dir: string;
  hasBundledScripts: boolean;
  bundledFileCount: number;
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
  bundleHash: string;
  embeddingVersion: number;
  pendingReview?: boolean;
  broken?: boolean;
}

export interface SkillsPayload {
  imported: ImportedSkill[];
  available: DiscoveredSkill[];
  newCount: number;
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const token = localStorage.getItem("authToken") || "";
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    throw Object.assign(new Error(body.error ?? "request failed"), { status: res.status, body });
  }
  return (await res.json()) as T;
}

export function useSkillsApi() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const list = useCallback(async (): Promise<SkillsPayload> => {
    setLoading(true);
    try { return await req<SkillsPayload>("/skills"); }
    finally { setLoading(false); }
  }, []);

  const importSkill = useCallback(async (id: string, confirmSuspicious = false) => {
    return await req<{ ok: true; skill: ImportedSkill } | { flags: string[]; excerpts?: Record<string, string[]> }>(
      "/skills/import",
      { method: "POST", body: JSON.stringify({ id, confirmSuspicious }) },
    );
  }, []);

  const unimportSkill = useCallback(async (id: string) => {
    return await req<{ ok: true }>(`/skills/import/${id}`, { method: "DELETE" });
  }, []);

  const patchSkill = useCallback(async (
    id: string,
    patch: { enabled?: boolean; allowBundledScripts?: boolean },
  ) => {
    return await req<{ ok: true; skill: ImportedSkill }>(`/skills/import/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  }, []);

  const rescan = useCallback(async (): Promise<SkillsPayload> => {
    return await req<SkillsPayload>("/skills/rescan", { method: "POST" });
  }, []);

  const markViewed = useCallback(async (): Promise<void> => {
    await req("/skills/mark-viewed", { method: "POST" });
  }, []);

  return { loading, error, setError, list, importSkill, unimportSkill, patchSkill, rescan, markViewed };
}
