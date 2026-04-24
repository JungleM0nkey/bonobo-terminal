/**
 * Live HF integration tests — gated to opt-in runs only.
 *
 * **Why this file ends in `.live.ts` and NOT `.live.test.ts`:**
 * Bun's test runner (1.3.10) auto-discovers every file whose name ends in
 * `.test.ts` / `.spec.ts` (or contains `_test_` / `_spec_`). It has no
 * `testPathIgnorePatterns` / `excludePatterns` equivalent in `bunfig.toml`.
 * So naming this file `*.live.test.ts` would force `bun test` to run it on
 * every invocation — exactly what the silent-skip gating in the original
 * `modelPortal.test.ts` was trying to avoid (only at runtime rather than
 * file-discovery time).
 *
 * Naming it `modelPortal.live.ts` means Bun's auto-discovery skips it
 * (the filename doesn't match the test-discovery pattern) while still
 * being runnable by explicit path: `bun test src/__tests__/services/*.live.ts`.
 * The `test:live` script in `server/package.json` wires that up.
 *
 * **Purpose:** these tests exercise real HuggingFace endpoints so drift in
 * their API shape surfaces here. They complement the deterministic
 * fetch-spy unit tests in `modelPortal.searchModels.test.ts` /
 * `modelPortal.resolveFile.test.ts`, which cover OUR code on every run.
 *
 * **Failure mode:** missing `HF_TOKEN` makes this file fail loudly at
 * `beforeAll` — it does NOT silently short-circuit. That was the whole
 * point of Cluster A.
 *
 * Part of Cluster A of
 * docs/superpowers/plans/2026-04-23-test-suite-reliability-roadmap.md.
 */
import { describe, it, expect, beforeAll } from "bun:test";
import {
  searchModels,
  resolveFile,
  getRepoInfo,
} from "../../services/modelPortal.js";

const LIVE_REPO_ID = "Qwen/Qwen3-0.6B-GGUF";

function requireHfToken(): void {
  if (!process.env.HF_TOKEN) {
    throw new Error(
      "HF_TOKEN env var required for live tests. " +
        "Set it in server/.env or export it before running `bun run test:live`.",
    );
  }
}

describe("live HF: searchModels", () => {
  beforeAll(requireHfToken);

  it("returns GGUF-filtered shape against the real HF API", async () => {
    const results = await searchModels({ q: "qwen3", limit: 3 });
    expect(results.length).toBeGreaterThan(0);
    expect(results[0]).toHaveProperty("id");
    expect(results[0]!.siblings.every((s) => s.rfilename.endsWith(".gguf"))).toBe(true);
  });
});

describe("live HF: resolveFile", () => {
  beforeAll(requireHfToken);

  it("resolves a discovered .gguf file (no hardcoded fixture to rot)", async () => {
    // Discover the filename at runtime rather than hardcoding. The previous
    // hardcoded `Qwen3-0.6B-Q4_K_M.gguf` rotted when the upstream repo
    // dropped that quant, and the test 404'd silently against live HF.
    // `getRepoInfo` exposes siblings already filtered to `.gguf` —
    // authoritative enough for picking a file, and avoids tree-endpoint
    // query-shape quirks that a narrow Cluster A test shouldn't be
    // responsible for disentangling.
    const info = await getRepoInfo(LIVE_REPO_ID);
    const sibling = info.siblings[0];
    if (!sibling) {
      throw new Error(
        `No .gguf siblings found in ${LIVE_REPO_ID} — ` +
          "repo layout may have changed or HF_TOKEN may lack access.",
      );
    }

    const resolved = await resolveFile(LIVE_REPO_ID, sibling.rfilename);
    // We don't assert on exact sha values because they change with each
    // upstream push — we assert on the SHAPE of the resolved object.
    expect(resolved.commitSha).toMatch(/^[a-f0-9]{40}$/);
    expect(resolved.blobSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(resolved.sizeBytes).toBeGreaterThan(0);
    expect(typeof resolved.downloadUrl).toBe("string");
    expect(resolved.downloadUrl.length).toBeGreaterThan(0);
  });
});
