/**
 * Regression tests for the `checkForUpdates` force-race.
 *
 * Old behavior: a `force=true` caller arriving mid-check would start a NEW
 * concurrent run. Both runs then wrote `lastResults` on completion and both
 * cleared `inflightUpdateCheck`, so a slow earlier non-force run could stomp
 * the newer force run's output (or vice-versa, depending on scheduling).
 *
 * New behavior (see modelPortal.ts):
 *   - Reuses in-flight when new caller's force is a subset of in-flight force.
 *   - Starts a second run when non-force in-flight + force=true arrives.
 *   - Monotonic token gates `lastResults` writes, so only the highest-token
 *     completion is allowed to publish state.
 *
 * We simulate HF calls by overriding globalThis.fetch with a controllable
 * queue: each test advances per-run "virtual fetches" by resolving the next
 * pending entry in the queue.
 */
import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import {
  checkForUpdates,
  getCachedUpdates,
  _resetUpdateCheckStateForTests,
} from "../../services/modelPortal.js";
import type { InstalledModel } from "../../types/modelPortal.js";

function makeInstalled(repoId: string, filename: string, commitSha: string): InstalledModel {
  return {
    repoId,
    filename,
    commitSha,
    blobSha256: "0".repeat(64),
    sizeBytes: 1024,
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
  resolve: (body: string) => void;
}

describe("checkForUpdates force-race", () => {
  let origFetch: typeof globalThis.fetch;
  let pending: Pending[];

  beforeEach(() => {
    _resetUpdateCheckStateForTests();
    origFetch = globalThis.fetch;
    pending = [];
    globalThis.fetch = ((input: unknown, _init?: unknown) => {
      const url = typeof input === "string" ? input : String(input);
      let resolveFn!: (body: string) => void;
      const promise = new Promise<Response>((resolve) => {
        resolveFn = (body: string) =>
          resolve(
            new Response(body, {
              status: 200,
              headers: { "Content-Type": "application/json" },
            }),
          );
      });
      pending.push({ url, resolve: resolveFn });
      return promise;
    }) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
    _resetUpdateCheckStateForTests();
  });

  /** Spin microtask queue until `n` fetches have been enqueued or we time out. */
  async function waitForPending(n: number): Promise<void> {
    for (let i = 0; i < 50 && pending.length < n; i++) {
      await new Promise((r) => setTimeout(r, 1));
    }
    if (pending.length < n) {
      throw new Error(
        `expected ${n} pending fetches, got ${pending.length}; urls=${pending.map((p) => p.url).join(", ")}`,
      );
    }
  }

  /** Resolve the next pending fetch with a repo-info body carrying `sha`.
   *  If the resulting sha equals the installed model's commitSha, the service
   *  short-circuits without a tree call — exactly what we want for test determinism. */
  function resolveRepoInfoAs(idx: number, sha: string) {
    const body = JSON.stringify({
      id: "a/b",
      author: "",
      downloads: 0,
      likes: 0,
      tags: [],
      lastModified: "",
      gated: false,
      siblings: [],
      sha,
    });
    pending[idx].resolve(body);
  }

  it("reuses in-flight promise when new caller is non-force", async () => {
    // Match installed sha === repo sha so no tree fetch is needed.
    const installed = [makeInstalled("a/b", "m.gguf", "sha-same")];
    const p1 = checkForUpdates(installed, false);
    const p2 = checkForUpdates(installed, false);
    expect(p1).toBe(p2);

    await waitForPending(1);
    resolveRepoInfoAs(0, "sha-same");
    const results = await p1;
    expect(results).toHaveLength(1);
    expect(results[0].hasUpdate).toBe(false);
  });

  it("non-force arriving while a force run is in-flight reuses the force run", async () => {
    const installed = [makeInstalled("a/b", "m.gguf", "sha-same")];
    const pForce = checkForUpdates(installed, true);
    await Promise.resolve();
    const pNonForce = checkForUpdates(installed, false);
    expect(pNonForce).toBe(pForce);

    await waitForPending(1);
    resolveRepoInfoAs(0, "sha-same");
    await pForce;
  });

  it("force=true arriving mid-check starts a 2nd run; token gating prevents stomp", async () => {
    // Note: we use a commitSha that MATCHES the repo-info responses' shas so
    // the service takes the fast `allSameSha` path (one fetch per run, no tree
    // call). We distinguish the two runs by which installed record they see —
    // but since we resolve each run's repo-info with a different `sha`, we
    // still observe the stomp/no-stomp via `latestCommitSha` in the output.
    //
    // To keep the short-circuit, the installed commitSha on each run matches
    // the repo-info reply; for BOTH runs we pass the same installed list
    // whose commitSha is set to the sha we'll reply with from the FORCE run
    // (since force's write must win and be observable). The stale non-force
    // run replies with a DIFFERENT sha — its hasUpdate will be true but that
    // run will also call getRepoTree (extra fetch), so we must also satisfy
    // the tree fetch or it'll hang. We handle both.
    const installed = [makeInstalled("a/b", "m.gguf", "sha-fresh")];

    // Run 1 (non-force).
    const p1 = checkForUpdates(installed, false);
    await waitForPending(1);

    // Run 2 (force=true).
    const p2 = checkForUpdates(installed, true);
    expect(p2).not.toBe(p1);
    await waitForPending(2);

    // Finish the FORCE run first with matching sha -> short-circuit.
    resolveRepoInfoAs(1, "sha-fresh");
    const forced = await p2;
    expect(forced[0].latestCommitSha).toBe("sha-fresh");
    expect(getCachedUpdates()[0].latestCommitSha).toBe("sha-fresh");

    // Finish the stale non-force run with a DIFFERENT sha. That triggers a
    // tree fetch; resolve it with an empty tree so the run completes.
    resolveRepoInfoAs(0, "sha-stale");
    await waitForPending(3);
    pending[2].resolve("[]");
    const stale = await p1;
    expect(stale[0].latestCommitSha).toBe("sha-stale");
    // Token gating must have rejected the stale run's write.
    expect(getCachedUpdates()[0].latestCommitSha).toBe("sha-fresh");
  });
});
