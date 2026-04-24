/**
 * Branch coverage for `checkForUpdates` (session-status item #11).
 *
 * The force-race concurrency contract has its own suite
 * (`modelPortal.forceRace.test.ts`) — this file deliberately does NOT overlap
 * with that scenario. Here we cover the per-branch behavior each single run
 * exhibits once it's running:
 *
 *   1. Debounce hit         — per-repo UPDATE_CHECK_DEBOUNCE_MS skip.
 *   2. Same-SHA fast path   — repo.sha === installed.commitSha → no tree call.
 *   3. Tree-diff path       — repo.sha differs → getRepoTree + per-file delta.
 *   4. Error fallback       — getRepoInfo throws; other repos still run.
 *   5. Untracked row skip   — `commitSha === ""` passes through with
 *                             `hasUpdate: false` and no HF fetch.
 *
 * All HF traffic is mocked by overriding `globalThis.fetch` with a queue-based
 * deferred-response shim (same pattern as `modelPortal.forceRace.test.ts`).
 * This lets each test advance HF round-trips one at a time and assert exactly
 * how many fetches were issued — which is how we verify "no fetch happened"
 * for the debounce-hit and untracked-row cases.
 */
import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import {
  checkForUpdates,
  getCachedUpdates,
  _resetUpdateCheckStateForTests,
  _resetHFFailureCounterForTests,
} from "../../services/modelPortal.js";
import { UPDATE_CHECK_DEBOUNCE_MS } from "../../config/limits.js";
import type { InstalledModel } from "../../types/modelPortal.js";

function makeInstalled(
  repoId: string,
  filename: string,
  commitSha: string,
  blobSha256 = "a".repeat(64),
  sizeBytes = 1024,
): InstalledModel {
  return {
    repoId,
    filename,
    commitSha,
    blobSha256,
    sizeBytes,
    modelPath: `/tmp/${filename}`,
    mmprojPath: null,
    splitParts: null,
    ggufMetadata: {
      architecture: "test",
      contextLength: 4096,
      parameterCount: null,
      chatTemplate: null,
      quantization: "Q4_K_M",
      hasVision: false,
    },
    presetId: `hf-${repoId}-${filename}`,
    installedAt: Date.now(),
    lastCheckedAt: null,
  };
}

interface Pending {
  url: string;
  resolve: (body: string, status?: number) => void;
  reject: (err: Error) => void;
}

/** Build a repo-info JSON body. Matching `sha` takes the fast path. */
function repoInfoBody(sha: string): string {
  return JSON.stringify({
    id: "owner/repo",
    author: "",
    downloads: 0,
    likes: 0,
    tags: [],
    lastModified: "",
    gated: false,
    siblings: [],
    sha,
  });
}

/** Build a tree JSON body. Entries with `lfs` carry the per-file sha256
 *  the update checker uses to decide `hasUpdate`.
 *
 *  Note: HF's upstream puts the sha256 hex in `lfs.oid`, not `lfs.sha256`.
 *  The portal's internal `TreeEntry` renames this on ingest to `lfs.sha256`
 *  so the rest of the service (notably `checkForUpdates`) can read a real
 *  sha256 digest. This fixture emits HF's real shape — the ingress schema
 *  parses it, and `getRepoTree` normalizes it before handing it downstream. */
function treeBody(entries: Array<{ path: string; lfsSha256?: string; lfsSize?: number }>): string {
  return JSON.stringify(
    entries.map((e) => ({
      path: e.path,
      size: e.lfsSize ?? 0,
      oid: "deadbeef",
      ...(e.lfsSha256
        ? { lfs: { oid: e.lfsSha256, size: e.lfsSize ?? 0 } }
        : {}),
    })),
  );
}

describe("checkForUpdates — branch coverage", () => {
  let origFetch: typeof globalThis.fetch;
  let pending: Pending[];

  beforeEach(() => {
    _resetUpdateCheckStateForTests();
    _resetHFFailureCounterForTests();
    origFetch = globalThis.fetch;
    pending = [];
    globalThis.fetch = ((input: unknown, _init?: unknown) => {
      const url = typeof input === "string" ? input : String(input);
      let resolveFn!: (body: string, status?: number) => void;
      let rejectFn!: (err: Error) => void;
      const promise = new Promise<Response>((resolve, reject) => {
        resolveFn = (body: string, status = 200) =>
          resolve(
            new Response(body, {
              status,
              headers: { "Content-Type": "application/json" },
            }),
          );
        rejectFn = (err: Error) => reject(err);
      });
      pending.push({ url, resolve: resolveFn, reject: rejectFn });
      return promise;
    }) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
    _resetUpdateCheckStateForTests();
    _resetHFFailureCounterForTests();
  });

  /** Spin the microtask queue until `n` fetches have been enqueued. */
  async function waitForPending(n: number): Promise<void> {
    for (let i = 0; i < 50 && pending.length < n; i++) {
      await new Promise((r) => setTimeout(r, 1));
    }
    if (pending.length < n) {
      throw new Error(
        `expected ${n} pending fetches, got ${pending.length}; urls=${pending
          .map((p) => p.url)
          .join(", ")}`,
      );
    }
  }

  /** Give the runtime a tick to settle — used to confirm *no* fetch fired. */
  async function settle(): Promise<void> {
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 1));
  }

  // ────────────────────────────────────────────────────────────────
  // 1. Debounce hit
  // ────────────────────────────────────────────────────────────────
  describe("per-repo debounce", () => {
    it("skips re-fetching a repo within UPDATE_CHECK_DEBOUNCE_MS; force=true bypasses", async () => {
      const sha = "c".repeat(40);
      const installed = [makeInstalled("owner/A", "m-Q4.gguf", sha)];

      // First call — should issue one fetch (repo-info).
      const p1 = checkForUpdates(installed, false);
      await waitForPending(1);
      expect(pending).toHaveLength(1);
      pending[0].resolve(repoInfoBody(sha));
      const r1 = await p1;
      expect(r1).toHaveLength(1);
      expect(r1[0].repoId).toBe("owner/A");
      expect(r1[0].hasUpdate).toBe(false);
      // Clear the queue — we want to observe fresh traffic for the next calls.
      pending = [];

      // Second call, immediately — within the debounce window; should NOT
      // enqueue any new fetches. The repo should still surface from the
      // cached `lastResults` (empty here if prior was pushed to cache).
      const r2 = await checkForUpdates(installed, false);
      await settle();
      expect(pending).toHaveLength(0);
      // Prior is preserved in lastResults and re-surfaced on debounce hit.
      expect(r2).toHaveLength(1);
      expect(r2[0].latestCommitSha).toBe(sha);

      // Third call with force=true — must bypass the debounce.
      const p3 = checkForUpdates(installed, true);
      await waitForPending(1);
      expect(pending).toHaveLength(1);
      pending[0].resolve(repoInfoBody(sha));
      const r3 = await p3;
      expect(r3).toHaveLength(1);
      expect(r3[0].hasUpdate).toBe(false);
    });

    // Sanity: the debounce constant is not zero — otherwise the "skip" branch
    // would be dead code. Env overrides can change the value but not to 0
    // without explicit action.
    it("UPDATE_CHECK_DEBOUNCE_MS is positive (regression guard for env misconfig)", () => {
      expect(UPDATE_CHECK_DEBOUNCE_MS).toBeGreaterThan(0);
    });
  });

  // ────────────────────────────────────────────────────────────────
  // 2. Same-SHA fast path
  // ────────────────────────────────────────────────────────────────
  describe("same-SHA fast path", () => {
    it("returns hasUpdate=false and latestCommitSha=current when repo.sha matches installed.commitSha", async () => {
      const sha = "f".repeat(40);
      const installed = [makeInstalled("owner/B", "m.gguf", sha)];

      const p = checkForUpdates(installed, false);
      await waitForPending(1);
      // Only ONE fetch — the repo-info. No tree call on the fast path.
      expect(pending).toHaveLength(1);
      expect(pending[0].url).toContain("/api/models/");
      pending[0].resolve(repoInfoBody(sha));

      const results = await p;
      expect(results).toHaveLength(1);
      const r = results[0];
      expect(r.repoId).toBe("owner/B");
      expect(r.filename).toBe("m.gguf");
      expect(r.currentCommitSha).toBe(sha);
      expect(r.latestCommitSha).toBe(sha);
      expect(r.hasUpdate).toBe(false);
      expect(r.sizeDelta).toBeNull();

      // Confirm: no tree fetch was ever issued.
      await settle();
      expect(pending).toHaveLength(1);
    });
  });

  // ────────────────────────────────────────────────────────────────
  // 3. Tree-diff path
  // ────────────────────────────────────────────────────────────────
  describe("tree-diff path", () => {
    it("fetches tree when repo sha changed and reports per-file update from lfs.sha256", async () => {
      const oldSha = "1".repeat(40);
      const newSha = "2".repeat(40);
      const oldBlob = "a".repeat(64);
      const newBlob = "b".repeat(64);
      const installed = [makeInstalled("owner/C", "m-Q4.gguf", oldSha, oldBlob, 1000)];

      const p = checkForUpdates(installed, false);

      // 1st: repo-info → returns DIFFERENT sha, forcing the tree call.
      await waitForPending(1);
      pending[0].resolve(repoInfoBody(newSha));

      // 2nd: tree with a new lfs sha256 and larger size.
      await waitForPending(2);
      expect(pending[1].url).toContain("/tree/");
      pending[1].resolve(
        treeBody([{ path: "m-Q4.gguf", lfsSha256: newBlob, lfsSize: 1500 }]),
      );

      const results = await p;
      expect(results).toHaveLength(1);
      const r = results[0];
      expect(r.repoId).toBe("owner/C");
      expect(r.currentCommitSha).toBe(oldSha);
      expect(r.latestCommitSha).toBe(newSha);
      expect(r.currentBlobSha256).toBe(oldBlob);
      expect(r.latestBlobSha256).toBe(newBlob);
      expect(r.hasUpdate).toBe(true);
      expect(r.sizeDelta).toBe(500);
    });

    it("falls back to pre-hash computeUpdate when the tree entry has no lfs block", async () => {
      // Non-LFS files (rare for GGUF but possible) — the service treats them
      // as "no verifiable blob delta" and passes the installed blobSha256
      // through, producing hasUpdate=false.
      const oldSha = "3".repeat(40);
      const newSha = "4".repeat(40);
      const installed = [makeInstalled("owner/D", "m.gguf", oldSha)];

      const p = checkForUpdates(installed, false);
      await waitForPending(1);
      pending[0].resolve(repoInfoBody(newSha));
      await waitForPending(2);
      pending[1].resolve(treeBody([{ path: "m.gguf" }]));

      const results = await p;
      expect(results).toHaveLength(1);
      expect(results[0].hasUpdate).toBe(false);
      expect(results[0].latestCommitSha).toBe(newSha);
    });
  });

  // ────────────────────────────────────────────────────────────────
  // 4. Error fallback per-repo
  // ────────────────────────────────────────────────────────────────
  describe("per-repo error fallback", () => {
    it("records no-update for the failing repo and still processes the others", async () => {
      // Two repos: owner/E fails its repo-info; owner/F succeeds.
      // Note: checkForUpdates iterates repos SEQUENTIALLY (awaits each
      // getRepoInfo before moving to the next), so we can't wait for two
      // pending fetches at once — we handle the first, then the second.
      const shaF = "e".repeat(40);
      const installed = [
        makeInstalled("owner/E", "e.gguf", "a".repeat(40)),
        makeInstalled("owner/F", "f.gguf", shaF),
      ];

      const p = checkForUpdates(installed, false);

      // Sequential fetch #1. Order of iteration follows Map insertion order,
      // which preserves the input-array order → owner/E is first.
      await waitForPending(1);
      expect(pending[0].url).toContain("owner/E");
      pending[0].reject(new Error("simulated network failure"));

      // After the catch path completes, the next iteration issues fetch #2.
      await waitForPending(2);
      expect(pending[1].url).toContain("owner/F");
      pending[1].resolve(repoInfoBody(shaF));

      const results = await p;

      // Spec: the failing repo's result defensively surfaces as hasUpdate:false.
      // If the current implementation omits the failing repo entirely (no
      // prior `lastResults` to fall back on), this assertion will FAIL and
      // that's a production bug to document — per task instructions we do
      // NOT adjust the assertion to match buggy behavior.
      const rE = results.find((r) => r.repoId === "owner/E");
      expect(rE).toBeDefined();
      expect(rE?.hasUpdate).toBe(false);

      // The healthy repo must be present regardless of what happened to E.
      const rF = results.find((r) => r.repoId === "owner/F");
      expect(rF).toBeDefined();
      expect(rF?.hasUpdate).toBe(false);
      expect(rF?.latestCommitSha).toBe(shaF);
    });
  });

  // ────────────────────────────────────────────────────────────────
  // 5. Untracked row skip
  // ────────────────────────────────────────────────────────────────
  describe("untracked rows (empty commit sha)", () => {
    it("passes through rows with empty commitSha as hasUpdate=false without any HF fetch", async () => {
      // Rows adopted by `scanModelsDir` carry commitSha:"" and blobSha256:"".
      const legacy: InstalledModel = {
        ...makeInstalled("owner/G", "legacy.gguf", ""),
        blobSha256: "",
      };
      const legacyEmptyBlobOnly: InstalledModel = {
        ...makeInstalled("owner/H", "halfway.gguf", "x".repeat(40)),
        blobSha256: "",
      };

      const p = checkForUpdates([legacy, legacyEmptyBlobOnly], false);
      // No repo-info fetch should fire for these — they short-circuit.
      // Give the runtime a tick to confirm nothing is enqueued.
      await settle();
      expect(pending).toHaveLength(0);

      const results = await p;
      expect(results).toHaveLength(2);
      for (const r of results) {
        expect(r.hasUpdate).toBe(false);
        expect(r.latestCommitSha).toBe("");
        expect(r.latestBlobSha256).toBe("");
        expect(r.sizeDelta).toBeNull();
      }

      // Cached state reflects the pass-through as well.
      const cached = getCachedUpdates();
      expect(cached).toHaveLength(2);
      expect(cached.every((r) => r.hasUpdate === false)).toBe(true);
    });

    it("mixes an untracked row with a tracked one — tracked row still gets checked", async () => {
      const trackedSha = "7".repeat(40);
      const installed = [
        { ...makeInstalled("owner/I", "legacy.gguf", ""), blobSha256: "" },
        makeInstalled("owner/J", "tracked.gguf", trackedSha),
      ];

      const p = checkForUpdates(installed, false);
      // Exactly one fetch — for owner/J only.
      await waitForPending(1);
      expect(pending).toHaveLength(1);
      expect(pending[0].url).toContain("owner/J");
      pending[0].resolve(repoInfoBody(trackedSha));

      const results = await p;
      expect(results).toHaveLength(2);
      const rI = results.find((r) => r.repoId === "owner/I");
      const rJ = results.find((r) => r.repoId === "owner/J");
      expect(rI?.hasUpdate).toBe(false);
      expect(rI?.latestCommitSha).toBe("");
      expect(rJ?.hasUpdate).toBe(false);
      expect(rJ?.latestCommitSha).toBe(trackedSha);
    });
  });
});
