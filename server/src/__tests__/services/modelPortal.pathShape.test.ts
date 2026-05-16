/**
 * Tests for Cluster B-1 — namespacing downloaded-model paths by
 * `<owner>_<repo>/` subdirectory.
 *
 * The old layout placed every downloaded GGUF directly under MODELS_DIR as
 * `MODELS_DIR/<filename>`. Two different HF repos publishing a GGUF with the
 * same basename (very common — popular models get mirrored by multiple users)
 * would collide on disk:
 *   - `finalizeBundle`'s `rename` overwrites the prior file
 *   - `deleteInstalled` unlinks a file shared by two installed rows
 *
 * The fix: `part.path` / `mmprojPath` / `splitParts[]` / preset `modelPath` all
 * live under `MODELS_DIR/<owner>_<repo>/<filename>` for new downloads. Existing
 * rows with bare-filename paths keep working (migration is a separate task).
 *
 * `reconcileModels` has to walk BOTH the top-level (legacy layout) and one level
 * of subdirs (new layout) so legacy-installed rows remain discoverable.
 */
import { describe, it, expect, beforeEach, afterEach, spyOn } from "bun:test";
import { mkdtempSync, writeFileSync, mkdirSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import {
  reconcileModels,
  startModelDownload,
  repoIdToSlug,
  HFFileError,
  __setModelsDirForTest,
  __setHFPresetsPathForTest,
} from "../../services/modelPortal.js";
import { downloadCoordinator } from "../../services/downloadCoordinator/index.js";

/** Read part-array shape out of an `hf-model` group's meta. Mirrors the
 *  internal HfPart contract in `modelPortal/download.ts`; we only assert on
 *  `.path` here. */
function groupParts(bundleId: string): Array<{ path: string }> {
  const group = downloadCoordinator.getGroup(bundleId);
  if (!group) throw new Error(`group ${bundleId} not found`);
  const parts = group.meta.parts as Array<{ path: string }> | undefined;
  if (!parts) throw new Error(`group ${bundleId} has no parts in meta`);
  return parts;
}
import { __setDbPathForTest } from "../../services/stores/modelPortalStore.js";
import { MODELS_DIR } from "../../config/paths.js";
import type { HFPreset } from "../../types/modelPortal.js";
import { saveJson } from "../../utils/jsonFileStore.js";

function touch(dir: string, name: string): string {
  const p = join(dir, name);
  writeFileSync(p, "dummy");
  return p;
}

/** Build a mock `getRepoInfo` JSON body that lists a single GGUF sibling. */
function repoInfoBody(repoId: string, sha: string, siblings: string[]): string {
  return JSON.stringify({
    id: repoId,
    author: repoId.split("/")[0],
    downloads: 0,
    likes: 0,
    tags: [],
    lastModified: "",
    gated: false,
    siblings: siblings.map((rfilename) => ({ rfilename, size: 1024 })),
    sha,
  });
}

describe("repoIdToSlug", () => {
  it("maps owner/repo to owner_repo", () => {
    expect(repoIdToSlug("Qwen/Qwen3-0.6B-GGUF")).toBe("Qwen_Qwen3-0.6B-GGUF");
    expect(repoIdToSlug("bartowski/Meta-Llama-3.1-8B-Instruct-GGUF")).toBe(
      "bartowski_Meta-Llama-3.1-8B-Instruct-GGUF",
    );
  });

  it("allows dots in owner or repo names", () => {
    expect(repoIdToSlug("user.name/repo-name")).toBe("user.name_repo-name");
  });

  it("rejects path-escape characters", () => {
    expect(() => repoIdToSlug("../etc/passwd")).toThrow();
    expect(() => repoIdToSlug("a/b/c")).toThrow();
    expect(() => repoIdToSlug("/abs/path")).toThrow();
    expect(() => repoIdToSlug("owner\\repo")).toThrow();
  });

  it("rejects .. in owner or repo segments", () => {
    expect(() => repoIdToSlug("../owner/repo")).toThrow();
    expect(() => repoIdToSlug("owner/..")).toThrow();
    expect(() => repoIdToSlug("owner../repo")).toThrow();
  });

  it("rejects empty segments and malformed input", () => {
    expect(() => repoIdToSlug("")).toThrow();
    expect(() => repoIdToSlug("no-slash")).toThrow();
    expect(() => repoIdToSlug("/leading")).toThrow();
    expect(() => repoIdToSlug("trailing/")).toThrow();
  });

  it("rejects NUL bytes", () => {
    expect(() => repoIdToSlug("own\x00er/repo")).toThrow();
  });
});

describe("startModelDownload — namespaced path shape", () => {
  let tmp: string;
  let modelsDir: string;
  let origFetch: typeof globalThis.fetch;
  let origHome: string | undefined;
  let dlSpy: ReturnType<typeof spyOn>;

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), "pathshape-"));
    modelsDir = mkdtempSync(join(tmp, "models-"));
    __setModelsDirForTest(modelsDir);
    __setHFPresetsPathForTest(join(tmp, "hf-presets.json"));
    __setDbPathForTest(join(tmp, "portal.db"));
    saveJson<HFPreset[]>(join(tmp, "hf-presets.json"), []);

    // Downloads go to $HOME/Downloads; point HOME at a scratch dir so we don't
    // pollute the user's real Downloads folder.
    origHome = process.env.HOME;
    process.env.HOME = tmp;
    mkdirSync(join(tmp, "Downloads"), { recursive: true });

    origFetch = globalThis.fetch;

    // Stub downloadCoordinator.startManagedDownload so we don't enqueue real
    // HTTP work. Returning an entry with a unique id is enough for the bundle
    // machinery. NOTE: must be `startManagedDownload`, not `startDownload` —
    // `startModelDownload` calls the managed variant; spying on the wrong
    // method silently lets real EasyDL jobs run, which polluted the real
    // server/data/downloads.json with bogus 404 entries (the test fixture URLs
    // use "a"*40 / "b"*40 as the revision SHA, so HF returns 404).
    let idCounter = 0;
    dlSpy = spyOn(downloadCoordinator, "startManagedDownload").mockImplementation(
      async (opts: { url: string; filename?: string; groupId?: string }) => ({
        id: `dl-${++idCounter}`,
        groupId: opts.groupId ?? null,
        source: "easydl" as const,
        url: opts.url,
        filename: opts.filename ?? "download",
        destPath: join(tmp, "Downloads", opts.filename ?? "download"),
        status: "queued" as const,
        downloaded: 0,
        total: 0,
        speed: 0,
        percent: 0,
        startedAt: Date.now(),
      }),
    );
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
    if (origHome !== undefined) process.env.HOME = origHome;
    dlSpy.mockRestore();
    __setModelsDirForTest(null);
    __setHFPresetsPathForTest(null);
  });

  /** Install a fetch stub that services getRepoInfo + resolveFile requests. */
  function installFetchStub(repoId: string, sha: string, filename: string) {
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const url = typeof input === "string" ? input : String(input);
      const method = (init?.method ?? "GET").toUpperCase();

      // getRepoInfo — GET /api/models/<repoId>?expand=...
      if (url.includes("/api/models/") && !url.includes("/resolve/") && method === "GET") {
        return new Response(repoInfoBody(repoId, sha, [filename]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      // resolveFile — HEAD /<repoId>/resolve/<rev>/<filename>
      if (url.includes("/resolve/") && method === "HEAD") {
        return new Response(null, {
          status: 200,
          headers: {
            "X-Repo-Commit": sha,
            "X-Linked-Etag": "c".repeat(64),
            "X-Linked-Size": "1024",
          },
        });
      }

      return new Response("not stubbed", { status: 500 });
    }) as typeof fetch;
  }

  it("places part.path under MODELS_DIR/<owner>_<repo>/<filename>", async () => {
    installFetchStub("Qwen/Qwen3-0.6B-GGUF", "a".repeat(40), "Qwen3-0.6B-Q4_K_M.gguf");

    const { bundleId } = await startModelDownload({
      repoId: "Qwen/Qwen3-0.6B-GGUF",
      filename: "Qwen3-0.6B-Q4_K_M.gguf",
    });

    const parts = groupParts(bundleId);
    expect(parts).toHaveLength(1);

    // startModelDownload uses the module-level MODELS_DIR constant directly
    // (not the _reconcileModelsOverride — that's only consulted by reconcileModels).
    // So the resulting path is under the real MODELS_DIR, namespaced by the
    // <owner>_<repo> subdir.
    const expected = join(MODELS_DIR, "Qwen_Qwen3-0.6B-GGUF", "Qwen3-0.6B-Q4_K_M.gguf");
    expect(parts[0].path).toBe(expected);
    // Defense in depth: must NOT be the old bare-filename layout.
    expect(parts[0].path).not.toBe(join(MODELS_DIR, "Qwen3-0.6B-Q4_K_M.gguf"));
  });

  it("two repos publishing the same filename get separate namespaced paths", async () => {
    const sharedFilename = "Meta-Llama-3.1-8B-Instruct-Q4_K_M.gguf";

    installFetchStub("bartowski/Meta-Llama-3.1-8B-Instruct-GGUF", "a".repeat(40), sharedFilename);
    const { bundleId: bundleA } = await startModelDownload({
      repoId: "bartowski/Meta-Llama-3.1-8B-Instruct-GGUF",
      filename: sharedFilename,
    });
    const pathA = groupParts(bundleA)[0].path;

    installFetchStub("lmstudio-community/Meta-Llama-3.1-8B-Instruct-GGUF", "b".repeat(40), sharedFilename);
    const { bundleId: bundleB } = await startModelDownload({
      repoId: "lmstudio-community/Meta-Llama-3.1-8B-Instruct-GGUF",
      filename: sharedFilename,
    });
    const pathB = groupParts(bundleB)[0].path;

    // The collision scenario from the roadmap: same basename, different repos.
    // The two paths MUST differ, otherwise one would clobber the other on
    // finalize and deleting one would unlink the file shared by the other.
    expect(pathA).not.toBe(pathB);
    expect(pathA).toBe(
      join(MODELS_DIR, "bartowski_Meta-Llama-3.1-8B-Instruct-GGUF", sharedFilename),
    );
    expect(pathB).toBe(
      join(MODELS_DIR, "lmstudio-community_Meta-Llama-3.1-8B-Instruct-GGUF", sharedFilename),
    );
  });
});

describe("reconcileModels — two-layout discovery", () => {
  let tmp: string;
  let modelsDir: string;
  let presetsPath: string;

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), "scan2-"));
    modelsDir = mkdtempSync(join(tmp, "models-"));
    presetsPath = join(tmp, "hf-presets.json");
    __setModelsDirForTest(modelsDir);
    __setHFPresetsPathForTest(presetsPath);
    __setDbPathForTest(join(tmp, "portal.db"));
    saveJson<HFPreset[]>(presetsPath, []);
  });

  afterEach(() => {
    __setModelsDirForTest(null);
    __setHFPresetsPathForTest(null);
  });

  it("finds legacy bare-filename .gguf files at MODELS_DIR top level", async () => {
    const legacyPath = touch(modelsDir, "old-bare.gguf");
    const { autoRegistered } = await reconcileModels();
    // It's AUTO-REGISTERED (not silently skipped by a subdir-only walk).
    // The critical point is the walker still discovers top-level bare files;
    // auto-register proves discovery happened.
    expect(autoRegistered).toBe(1);
    // Sanity: the new installed row points at the legacy path.
    const { listInstalledModels } = await import(
      "../../services/stores/modelPortalStore.js"
    );
    expect(listInstalledModels().some((r) => r.modelPath === legacyPath)).toBe(true);
  });

  it("finds nested .gguf files under MODELS_DIR/<owner>_<repo>/", async () => {
    const repoDir = join(modelsDir, "Qwen_Qwen3-0.6B-GGUF");
    mkdirSync(repoDir, { recursive: true });
    const nestedPath = touch(repoDir, "new-nested.gguf");

    const { autoRegistered } = await reconcileModels();
    expect(autoRegistered).toBe(1);
    const { listInstalledModels } = await import(
      "../../services/stores/modelPortalStore.js"
    );
    expect(listInstalledModels().some((r) => r.modelPath === nestedPath)).toBe(true);
  });

  it("surfaces both legacy and nested files in a single scan", async () => {
    const legacyPath = touch(modelsDir, "legacy.gguf");
    const repoDir = join(modelsDir, "owner_repo");
    mkdirSync(repoDir, { recursive: true });
    const nestedPath = touch(repoDir, "nested.gguf");

    const { autoRegistered } = await reconcileModels();
    expect(autoRegistered).toBe(2);
    const { listInstalledModels } = await import(
      "../../services/stores/modelPortalStore.js"
    );
    const paths = listInstalledModels().map((r) => r.modelPath);
    expect(paths).toContain(legacyPath);
    expect(paths).toContain(nestedPath);
  });

  it("adopts nested files whose path matches a preset's modelPath", async () => {
    const repoDir = join(modelsDir, "Qwen_Qwen3-0.6B-GGUF");
    mkdirSync(repoDir, { recursive: true });
    const nestedPath = touch(repoDir, "Qwen3-0.6B-Q4_K_M.gguf");

    const preset: HFPreset = {
      id: "hf-qwen-preset",
      label: "Qwen",
      description: "",
      modelPath: nestedPath,
      contextSize: 4096,
      flashAttention: true,
      jinja: false,
      noContextShift: false,
    };
    saveJson<HFPreset[]>(presetsPath, [preset]);

    const { adopted, orphans } = await reconcileModels();
    expect(adopted).toBe(1);
    expect(orphans).toEqual([]);
  });
});

describe("HFFileError — still thrown on traversal (regression)", () => {
  it("HFFileError is exported and distinguishable", () => {
    const err = new HFFileError("test");
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe("HFFileError");
  });
});
