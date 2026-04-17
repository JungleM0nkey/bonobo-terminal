import { init, registerRemotes, loadRemote } from "@module-federation/runtime";
import { resolveRemoteUrl, type ResolveMode } from "./remoteResolver";

export type Category = "Inputs" | "Display" | "Layout" | "Status" | "Specialized";

export interface ComponentExampleBundle {
  name: string;
  render: () => unknown;
  source: string;
}

export interface ComponentBundle {
  slug: string;
  name: string;
  category: Category;
  description: string;
  examples: ComponentExampleBundle[];
}

export interface ManifestModule {
  components: ComponentBundle[];
  version: string;
}

interface Backend {
  register: (entry: string) => void;
  load: () => Promise<ManifestModule>;
  loadLocal: () => Promise<ManifestModule>;
}

let backend: Backend = {
  register(entry) {
    registerRemotes([{ name: "bonobo_ui", entry, type: "module" }], { force: true });
  },
  async load() {
    const mod = await loadRemote<ManifestModule>("bonobo_ui/manifest");
    if (!mod) throw new Error("loadRemote returned null");
    return mod;
  },
  async loadLocal() {
    // Aliased to `~/bonobo-ui/src/federation/manifest.dynamic.ts` by the host
    // Vite when `@bonobo/ui` is symlinked. Runs the viewer through a single
    // dev server with HMR and no codegen step. Using a variable here prevents
    // Vite from statically resolving the import at production build time — the
    // package doesn't export this path, so the static resolver would fail.
    const modulePath = "@bonobo/ui/federation-manifest";
    const mod = (await import(
      /* @vite-ignore */ modulePath
    )) as ManifestModule;
    return mod;
  },
};

export function __setBackend(b: Backend) {
  backend = b;
}

let initialized = false;
function ensureInit() {
  if (initialized) return;
  init({ name: "bonobo_terminal_host", remotes: [] });
  initialized = true;
}

const CACHE_PREFIX = "bonobo-ui.viewer.manifest-cache:";

interface SerializedExample {
  name: string;
  source: string;
}
interface SerializedBundle {
  slug: string;
  name: string;
  category: Category;
  description: string;
  examples: SerializedExample[];
}
interface SerializedManifest {
  components: SerializedBundle[];
  version: string;
}

function writeCache(key: string, manifest: ManifestModule) {
  try {
    const serial: SerializedManifest = {
      version: manifest.version,
      components: manifest.components.map((c) => ({
        slug: c.slug,
        name: c.name,
        category: c.category,
        description: c.description,
        examples: c.examples.map((e) => ({ name: e.name, source: e.source })),
      })),
    };
    localStorage.setItem(CACHE_PREFIX + key, JSON.stringify(serial));
  } catch {
    /* quota exceeded etc. */
  }
}

function readCache(key: string): ManifestModule | null {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SerializedManifest;
    return {
      version: parsed.version + " (cached)",
      components: parsed.components.map((c) => ({
        ...c,
        examples: c.examples.map((e) => ({ ...e, render: () => null })),
      })),
    };
  } catch {
    return null;
  }
}

export async function loadManifestByMode(
  mode: ResolveMode,
  opts: { fallbackToCache?: boolean } = {},
): Promise<ManifestModule> {
  if (mode === "local") {
    // No network round-trip, no cache needed — the module is part of the host bundle via alias.
    return backend.loadLocal();
  }

  ensureInit();
  const url = await resolveRemoteUrl(mode);
  try {
    backend.register(url);
    const manifest = await backend.load();
    writeCache(url, manifest);
    return manifest;
  } catch (err) {
    if (opts.fallbackToCache) {
      const cached = readCache(url);
      if (cached) return cached;
    }
    throw err;
  }
}
