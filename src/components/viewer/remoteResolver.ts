import { apiFetch } from "../../services/api";

export type ResolveMode = "local" | "latest" | { tag: string };

interface ResolveOpts {
  localOverride?: string;
  fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>;
}

interface ProxyRelease {
  tag: string;
  assets: Array<{ name: string; size: number; url: string }>;
}

export async function resolveRemoteUrl(
  mode: ResolveMode,
  opts: ResolveOpts = {},
): Promise<string> {
  if (mode === "local") {
    // Fallback path — callers should normally route `local` through the direct
    // import in remoteLoader.ts. This URL only matters if bonobo-ui is NOT
    // symlinked and the user has explicitly started `bun run dev:remote`.
    return (
      opts.localOverride ??
      (import.meta.env.VITE_BONOBO_UI_LOCAL_URL as string | undefined) ??
      "http://localhost:5000/remoteEntry.js"
    );
  }

  const tag = mode === "latest" ? "latest" : mode.tag;
  const fetchImpl = opts.fetchImpl ?? apiFetch;
  const res = await fetchImpl(`/api/bonobo-ui/releases/${encodeURIComponent(tag)}`);
  if (!res.ok) throw new Error(`terminal proxy returned ${res.status}`);
  const release = (await res.json()) as ProxyRelease;
  const entry = release.assets.find((a) => a.name === "remoteEntry.js");
  if (!entry) throw new Error(`remoteEntry.js missing from release ${release.tag}`);
  return entry.url;
}

export interface ReleaseSummary {
  tag: string;
  publishedAt: string;
}

export async function listReleases(
  fetchImpl: (input: string, init?: RequestInit) => Promise<Response> = apiFetch,
): Promise<ReleaseSummary[]> {
  const res = await fetchImpl("/api/bonobo-ui/releases");
  if (!res.ok) throw new Error(`terminal proxy returned ${res.status}`);
  return (await res.json()) as ReleaseSummary[];
}
