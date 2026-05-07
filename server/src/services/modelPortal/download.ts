/**
 * Download coordinator + finalizer.
 *
 * Owns the in-memory `bundles` Map: every concurrent download lives here
 * keyed by bundleId. The finalizer reads from the same Map (after every
 * part completes), verifies SHA256, moves files into MODELS_DIR, parses
 * the GGUF header, mints the auto-preset, and writes the installed_models
 * row. Bundles are evicted from the Map on success or failure to keep the
 * structure bounded.
 *
 * Combined into one file because finalize directly reads bundle state —
 * splitting them would force a module-private accessor for one cross-section
 * Map reader and gain nothing in clarity.
 */

import { join, sep, dirname } from "path";
import { statSync, existsSync, createReadStream } from "fs";
import { rename, unlink, copyFile, mkdir } from "fs/promises";
import { pipeline } from "stream/promises";
import { createHash } from "crypto";

import type { HFPreset, InstalledModel } from "../../types/modelPortal.js";
import { getModelsDir } from "../../config/paths.js";
import { downloadManager } from "../downloadManager.js";
import { upsertInstalledModel, getInstalledModel as storeGet } from "../stores/modelPortalStore.js";

import { modelPortalEvents } from "./events.js";
import {
  detectMmprojSibling,
  detectSplitParts,
  HFFileError,
  repoIdToSlug,
  sanitizeRfilename,
} from "./filenames.js";
import { getHfToken } from "./hf/client.js";
import { getRepoInfo, resolveFile } from "./hf/repo.js";
import { parseGgufLocal } from "./gguf.js";
import { presetIdFor, upsertHFPreset } from "./presets.js";

/** In-memory tracking of in-flight bundles (not persisted — bundles are
 *  ephemeral; per-file download progress persists in downloadManager). */
export interface Bundle {
  bundleId: string;
  repoId: string;
  primaryFilename: string;
  commitSha: string;
  blobSha256: string;
  sizeBytes: number;
  downloadIds: string[];
  parts: Array<{ filename: string; sha256: string; size: number; path: string; downloadId: string }>;
  mmprojFilename: string | null;
  splitParts: string[] | null;
  startedAt: number;
  status: "downloading" | "verifying" | "complete" | "error";
  /** MODELS_DIR at the moment the bundle was enqueued. Used as the finalize-
   *  time guard root so a `setModelsDir()` call mid-download can't invalidate
   *  a bundle whose part paths were built against the older root. */
  modelsRoot: string;
}

const bundles = new Map<string, Bundle>();

export interface StartModelDownloadInput {
  repoId: string;
  filename: string;
  commitSha?: string;
  includeMmproj?: boolean;
}

export interface StartModelDownloadResult {
  bundleId: string;
  downloadIds: string[];
  mmprojPrompt: boolean;
}

/** Begin a model download. Resolves HEAD, detects split + mmproj, and
 *  enqueues all necessary file downloads through downloadManager. */
export async function startModelDownload(
  input: StartModelDownloadInput,
): Promise<StartModelDownloadResult> {
  // Sanitize the user-supplied primary filename before anything else. If HF's
  // tree comes back with a subdir/escape in a sibling, it'll be caught later
  // when we enumerate splits/mmproj.
  sanitizeRfilename(input.filename);

  const repo = await getRepoInfo(input.repoId);
  const commitSha = input.commitSha ?? repo.sha;
  // Only trust siblings that pass sanitization. If HF returns an unsupported
  // path (subdir, escape, etc.), drop it from consideration rather than
  // throwing — unrelated siblings shouldn't block a legitimate primary file.
  const siblings = repo.siblings
    .map((s) => s.rfilename)
    .filter((s) => {
      try { sanitizeRfilename(s); return true; } catch { return false; }
    });

  const splitSet = detectSplitParts(input.filename, siblings);
  const mmprojSibling = detectMmprojSibling(siblings);
  const mmprojPrompt = mmprojSibling != null && input.includeMmproj === undefined;

  // Use crypto.randomUUID() for consistency with downloadManager and to get
  // collision-resistant IDs (the previous Math.random slice was only ~30 bits
  // of entropy — plenty for a handful of concurrent bundles, but worth
  // strengthening while we're touching this path).
  const bundleId = crypto.randomUUID();

  // Pre-flight: confirm the configured MODELS_DIR exists. paths.ts mkdir-p's
  // it on startup and again whenever setModelsDir() accepts a new value, so
  // this should only fail if someone removed the directory out-of-band.
  const modelsRoot = getModelsDir();
  try {
    statSync(modelsRoot);
  } catch {
    throw new Error("MODELS_DIR does not exist and could not be created");
  }

  const filesToDownload: string[] = splitSet ?? [input.filename];
  if (mmprojSibling && input.includeMmproj) filesToDownload.push(mmprojSibling);

  // Namespace every downloaded file by <owner>_<repo>/ subdir. Prevents the
  // basename-collision bug where two different HF repos publishing a GGUF
  // with the same filename would overwrite each other on disk (and unlink
  // each other on delete). `repoIdToSlug` validates the repoId shape.
  const ownerSlug = repoIdToSlug(input.repoId);

  const parts: Bundle["parts"] = [];
  const downloadIds: string[] = [];
  const token = getHfToken();

  try {
    for (const f of filesToDownload) {
      // Final sanity check before any filesystem/URL interpolation — resolveFile
      // also sanitizes, but doing it here too means destPath is safe before we
      // call join().
      sanitizeRfilename(f);
      const resolved = await resolveFile(input.repoId, f, commitSha);
      // Intended final destination — finalizeBundle moves the file here after
      // SHA verification. Namespaced by <owner>_<repo>/ subdir; mkdir-p happens
      // inside finalizeBundle right before the move so the race between
      // enqueue and finalize stays tight.
      const destPath = join(modelsRoot, ownerSlug, f);

      // Collision guard (defense in depth): the subdir namespace should
      // already prevent same-(owner, repo) double-installs from stomping
      // each other, but if a stale file is sitting at destPath from a prior
      // botched run AND no installed_models row references it, refuse to
      // start. Legitimate re-installs of the same (repoId, filename) are
      // allowed through — upsertInstalledModel updates the existing row.
      if (existsSync(destPath)) {
        const existing = storeGet(input.repoId, f);
        if (!existing || existing.modelPath !== destPath) {
          throw new Error(
            `Refusing to overwrite ${destPath}: file exists and is not registered to ${input.repoId}/${f}. Remove it manually or register it before retrying.`,
          );
        }
      }
      // Auth: only send Authorization header if NOT a pre-signed CDN URL.
      // HF's CDN (cdn-lfs.hf.co) signs URLs via query string — adding
      // Authorization on top can 400 the request.
      const shouldAuth = token && !resolved.downloadUrl.includes("cdn-lfs.hf.co");
      // skipSizeCheck: the install pipeline is the model-portal's official
      // multi-GB download path. The 2 GB cap (LIMITS.maxDownloadSizeBytes)
      // belongs to the generic `download_file` tool — letting it fire here
      // kills installs of any modern GGUF (>2 GB is the norm) with an error
      // message that misleadingly tells the model to "use exec_command with
      // wget/curl", causing it to abandon the install macro and fish for
      // GGUFs manually. See server/dumps/dump-1f5734bf-1778090955025.json.
      const entry = await downloadManager.startDownload(
        resolved.downloadUrl,
        // Pass only the basename — downloadManager strips directory components
        // anyway. The manager places files in its own downloadDir; Task 11
        // moves them to MODELS_DIR after SHA verification.
        f.includes("/") ? f.split("/").pop()! : f,
        {
          ...(shouldAuth ? { extraHeaders: { Authorization: `Bearer ${token}` } } : {}),
          skipSizeCheck: true,
        },
      );
      const dlId = entry.id;
      downloadIds.push(dlId);
      parts.push({
        filename: f,
        sha256: resolved.blobSha256,
        size: resolved.sizeBytes,
        path: destPath,
        downloadId: dlId,
      });
    }
  } catch (err) {
    // Roll back: cancel any downloads that were already enqueued so we don't
    // leave orphan EasyDL instances pulling gigabytes with no bundle record.
    for (const id of downloadIds) {
      try {
        downloadManager.cancelDownload(id);
      } catch {
        // best-effort — ignore cancel errors
      }
    }
    throw err;
  }

  const primary = parts.find((p) => p.filename === input.filename) ?? parts[0];
  bundles.set(bundleId, {
    bundleId,
    repoId: input.repoId,
    primaryFilename: input.filename,
    commitSha,
    blobSha256: primary.sha256,
    sizeBytes: primary.size,
    downloadIds,
    parts,
    mmprojFilename: mmprojSibling && input.includeMmproj ? mmprojSibling : null,
    splitParts: splitSet ?? null,
    startedAt: Date.now(),
    status: "downloading",
    modelsRoot,
  });

  return { bundleId, downloadIds, mmprojPrompt };
}

export function getBundle(bundleId: string): Bundle | undefined {
  return bundles.get(bundleId);
}

/** Look up the bundle whose parts include this downloadId. */
export function findBundleByDownloadId(downloadId: string): Bundle | undefined {
  for (const b of bundles.values()) {
    if (b.downloadIds.includes(downloadId)) return b;
  }
  return undefined;
}

// ── Finalization ─────────────────────────────────────────────────────

/** Stream a file through sha256 and return the hex digest. Uses `pipeline()`
 *  from `node:stream/promises` so stream errors (including the rare "error
 *  after data events" case) reject deterministically and cleanly tear down
 *  both source stream and hash transform. I/O errors (ENOENT, read failures,
 *  etc.) propagate. */
export async function computeFileSha256(filePath: string): Promise<string> {
  const hash = createHash("sha256");
  await pipeline(createReadStream(filePath), hash);
  return hash.digest("hex").toLowerCase();
}

async function verifyFileSha256(filePath: string, expected: string): Promise<boolean> {
  const actual = await computeFileSha256(filePath);
  return actual === expected.toLowerCase();
}

/** Called when every part of a bundle has finished downloading.
 *  Verifies SHA256 for each, moves files from ~/Downloads to MODELS_DIR,
 *  parses GGUF metadata from the primary file, creates an HFPreset, and
 *  writes the installed_models row. Removes the bundle from the in-memory
 *  map on both success and failure. */
export async function finalizeBundle(bundleId: string): Promise<InstalledModel> {
  const bundle = bundles.get(bundleId);
  if (!bundle) throw new Error(`Unknown bundleId: ${bundleId}`);

  // Cancel race: if the bundle was cancelled or errored between part completion
  // and the invocation of finalizeBundle (the completion handler in
  // routes/models.ts already guards this, but we defend here too in case the
  // function is called from another entry point), bail out with a no-op. We
  // return a deliberately bogus minimal result to satisfy the return type —
  // callers should check bundle state before expecting installed rows.
  if (bundle.status !== "downloading") {
    throw new Error(
      `finalizeBundle called on bundle in status=${bundle.status}; skipping (likely cancelled mid-finalize)`,
    );
  }

  try {
    bundle.status = "verifying";
    modelPortalEvents.emit("download.verifying", {
      bundleId,
      filename: bundle.primaryFilename,
    });

    // Verify and move every part. `part.path` is the intended MODELS_DIR
    // destination; the actual download lives at downloadManager's entry.destPath.
    for (const part of bundle.parts) {
      // Defense in depth: the filename was sanitized before entering the bundle,
      // but re-assert that the destination path still lives under MODELS_DIR
      // before rename(). This catches any future regression where part.path
      // could be constructed from an unsanitized source.
      // Use the bundle's snapshot of MODELS_DIR at enqueue time, not the
      // currently-configured value. If the user changed the path mid-download,
      // the bundle's part paths are still under the OLD root — that's fine,
      // existing rows store absolute modelPath so they stay reachable. The
      // startsWith check exists to catch unsanitized-path regressions, not to
      // re-enforce the runtime setting.
      if (!part.path.startsWith(bundle.modelsRoot + sep) && part.path !== bundle.modelsRoot) {
        throw new HFFileError(
          `refusing to finalize to path outside bundle MODELS_DIR root: ${part.path}`,
        );
      }
      const entry = downloadManager.getDownload(part.downloadId);
      const sourcePath = entry?.destPath ?? part.path; // fallback (shouldn't happen)
      const ok = await verifyFileSha256(sourcePath, part.sha256);
      if (!ok) {
        try { await unlink(sourcePath); } catch { /* best-effort */ }
        const err = `SHA256 mismatch on ${part.filename}`;
        modelPortalEvents.emit("download.error", {
          bundleId,
          downloadId: part.downloadId,
          filename: part.filename,
          error: err,
          retriable: true,
        });
        bundle.status = "error";
        throw new Error(err);
      }
      // Move (rename) from downloadDir to MODELS_DIR if different
      if (sourcePath !== part.path) {
        // Ensure the <owner>_<repo>/ subdirectory exists before the rename.
        // mkdir-p is idempotent; doing it per-part is cheap and keeps each
        // part's finalization self-contained (so one part's failure doesn't
        // leave a sibling's target directory unprepared).
        await mkdir(dirname(part.path), { recursive: true });
        try {
          await rename(sourcePath, part.path);
        } catch (err) {
          const code = (err as NodeJS.ErrnoException)?.code;
          if (code === "EXDEV") {
            await copyFile(sourcePath, part.path);
            await unlink(sourcePath);
          } else {
            throw err;
          }
        }
      }
    }

    const primary = bundle.parts.find((p) => p.filename === bundle.primaryFilename)!;
    const mmprojPart = bundle.mmprojFilename
      ? bundle.parts.find((p) => p.filename === bundle.mmprojFilename)
      : null;

    // Parse GGUF metadata from the final file
    const ggufMetadata = await parseGgufLocal(primary.path, primary.filename, !!mmprojPart);

    // Auto-create preset using the existing HFPreset shape
    const presetId = presetIdFor(bundle.repoId, bundle.primaryFilename);
    const repoTail = bundle.repoId.split("/").pop() ?? bundle.repoId;
    const preset: HFPreset = {
      id: presetId,
      label: `${repoTail} (${ggufMetadata.quantization})`,
      description: `Auto-added from Hugging Face: ${bundle.repoId}`,
      modelPath: primary.path,
      contextSize: ggufMetadata.contextLength,
      flashAttention: true,
      jinja: false,
      noContextShift: false,
      gpuLayers: 999,
      nativeToolCalling: true,
      mmproj: mmprojPart?.path,
      vision: !!mmprojPart,
    };
    await upsertHFPreset(preset);

    // splitPaths holds ONLY the secondary split parts — the primary path is
    // already captured in `modelPath` (installed.modelPath = primary.path).
    // Keeping the primary out of splitPaths avoids duplicate unlink() attempts
    // in `deleteInstalled` and a duplicate basename in `scanModelsDir`'s
    // companion set. If the bundle has no split parts, splitPaths is [].
    const splitPaths = bundle.splitParts
      ? bundle.parts
          .filter((p) => p.filename !== bundle.mmprojFilename && p.filename !== bundle.primaryFilename)
          .map((p) => p.path)
      : null;

    const installed: InstalledModel = {
      repoId: bundle.repoId,
      filename: bundle.primaryFilename,
      commitSha: bundle.commitSha,
      blobSha256: primary.sha256,
      sizeBytes: primary.size,
      modelPath: primary.path,
      mmprojPath: mmprojPart?.path ?? null,
      splitParts: splitPaths,
      ggufMetadata,
      presetId,
      installedAt: Date.now(),
      lastCheckedAt: Date.now(),
    };
    upsertInstalledModel(installed);

    bundle.status = "complete";
    modelPortalEvents.emit("download.complete", { bundleId, installedModel: installed });
    return installed;
  } finally {
    // Always evict the bundle from the in-memory map — success OR failure.
    // Prevents the Map from growing unbounded across long-running sessions.
    bundles.delete(bundleId);
  }
}

// ── Bundle lifecycle controls ────────────────────────────────────

/** Pause all downloads in a bundle. Returns true on success, false if bundle missing. */
export function pauseBundle(bundleId: string): boolean {
  const b = bundles.get(bundleId);
  if (!b) return false;
  for (const id of b.downloadIds) downloadManager.pauseDownload(id);
  return true;
}

/** Resume all paused downloads in a bundle. Returns true on success, false if bundle missing. */
export function resumeBundle(bundleId: string): boolean {
  const b = bundles.get(bundleId);
  if (!b) return false;
  for (const id of b.downloadIds) downloadManager.resumeDownload(id);
  return true;
}

/** Cancel a bundle: stops all downloads and removes partial files.
 *  Returns true on success, false if bundle missing.
 *
 *  Note: the update handler in routes/models.ts filters out non-"downloading"
 *  bundles, so setting status to "error" here also short-circuits any still-
 *  in-flight part-completion events that race with cancel. */
export async function cancelBundle(bundleId: string): Promise<boolean> {
  const b = bundles.get(bundleId);
  if (!b) return false;
  // Flag the bundle as terminal BEFORE awaiting anything. Any concurrent
  // downloadManager "update" events that fire for this bundle's parts will
  // now see status !== "downloading" and skip the doneSet/finalize path.
  b.status = "error";
  for (const id of b.downloadIds) {
    try { downloadManager.cancelDownload(id); } catch { /* best-effort */ }
  }
  for (const p of b.parts) {
    try { await unlink(p.path); } catch { /* best-effort */ }
  }
  bundles.delete(bundleId);
  return true;
}

