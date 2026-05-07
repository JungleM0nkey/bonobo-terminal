/**
 * Regression: the model-portal install pipeline routes multi-GB GGUF
 * downloads through downloadManager. Before this fix, every install of a
 * model >2 GB was killed by the metadata-event size cap with the message
 * "exceeds 2.0 GB limit. Use exec_command with wget/curl for larger files",
 * which then misled the LLM into abandoning the install_model_for_hardware
 * macro and fishing around with curl manually (see
 * server/dumps/dump-1f5734bf-1778090955025.json).
 *
 * The fix: StartDownloadOptions.skipSizeCheck opts out of the cap. This
 * test exercises the extracted `_checkSize` predicate directly so we can
 * cover both paths without spinning up a real EasyDL instance.
 */

import { describe, expect, test, beforeEach } from "bun:test";
import { downloadManager } from "../../services/downloadManager.js";
import { LIMITS } from "../../config/limits.js";

type CheckSizeResult = { ok: true } | { ok: false; error: string };
interface ManagerInternals {
  _checkSize(id: string, size: number): CheckSizeResult;
  skipSizeCheckSet: Set<string>;
}

const internals = downloadManager as unknown as ManagerInternals;

beforeEach(() => {
  internals.skipSizeCheckSet.clear();
});

describe("DownloadManager._checkSize", () => {
  test("rejects downloads that exceed the cap when skipSizeCheck is not set", () => {
    const oversized = LIMITS.maxDownloadSizeBytes + 1;
    const verdict = internals._checkSize("dl-1", oversized);
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) {
      // Sanity: the message that previously misled the model is still
      // emitted for the generic download_file path. That's intentional —
      // it's only wrong in the install-pipeline context, which now opts out.
      expect(verdict.error).toContain("exceeds");
      expect(verdict.error).toContain("GB limit");
    }
  });

  test("allows downloads at or below the cap regardless of skip flag", () => {
    const atCap = LIMITS.maxDownloadSizeBytes;
    expect(internals._checkSize("dl-2", atCap).ok).toBe(true);
    expect(internals._checkSize("dl-3", 1024).ok).toBe(true);
  });

  test("allows oversized downloads when the id opted into skipSizeCheck", () => {
    // Mimic the path startDownload(...) takes when options.skipSizeCheck
    // is true: the id is added to the bypass set before _startInstance
    // wires up the metadata listener.
    const id = "install-pipeline-shard";
    internals.skipSizeCheckSet.add(id);
    const huge = 25 * 1024 * 1024 * 1024; // 25 GB — Qwen3.6-35B Q5_K_M-ish
    const verdict = internals._checkSize(id, huge);
    expect(verdict.ok).toBe(true);
  });

  test("bypass is per-id — a sibling download still gets the cap", () => {
    internals.skipSizeCheckSet.add("install-shard");
    const huge = 25 * 1024 * 1024 * 1024;
    expect(internals._checkSize("install-shard", huge).ok).toBe(true);
    expect(internals._checkSize("download_file-call", huge).ok).toBe(false);
  });
});
