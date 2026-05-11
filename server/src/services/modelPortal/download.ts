/**
 * Download orchestration for HF model bundles.
 *
 * Phase 10 / Task 10: the legacy `Bundle` Map has been retired. HF model
 * downloads now flow through the DownloadCoordinator's group machinery —
 * `startModelDownload` creates an `hf-model` group, attaches each part as a
 * managed member download, and registers a post-processor that runs after
 * every part transitions to `complete`. The post-processor verifies SHA256,
 * moves files into MODELS_DIR, parses the GGUF header, mints the auto-preset,
 * and writes the installed_models row.
 *
 * Lifecycle controls (`pause`/`resume`/`cancel`) and lookups
 * (`getGroup`/`findGroupByMember`) live on the coordinator now — routes call
 * those directly. This file keeps just the download enqueue + finalize wiring.
 *
 * Group state is in-memory only. Restart loses group records; member entries
 * reload as `error("Server restarted")` per the coordinator's persistence
 * contract. Frontends treat unknown groupIds as failed.
 */

import { join, sep, dirname } from "path";
import { statSync, existsSync, createReadStream } from "fs";
import { rename, unlink, copyFile, mkdir } from "fs/promises";
import { pipeline } from "stream/promises";
import { createHash } from "crypto";

import type { HFPreset, InstalledModel } from "../../types/modelPortal.js";
import { getModelsDir } from "../../config/paths.js";
import { downloadCoordinator } from "../downloadCoordinator/index.js";
import type {
  DownloadEntry,
  DownloadGroup,
  GroupPostProcessor,
} from "../downloadCoordinator/types.js";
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

// ── Internal HF group meta shape ──────────────────────────────────────
//
// Stored on `DownloadGroup.meta` at create time and read back by the
// post-processor. The cast through `unknown` is acceptable because the meta
// is constructed and consumed inside this module — the boundary is internal.

interface HfPart {
  /** HF-side filename (may include directory components in pathological repos,
   *  but those are sanitized at enqueue). */
  filename: string;
  /** Hex sha256 from the HF resolve HEAD. */
  sha256: string;
  /** Size in bytes from the HF resolve HEAD. */
  size: number;
  /** Intended destination path under `<modelsRoot>/<owner>_<repo>/<filename>`. */
  path: string;
  /** Basename used to match this part back to a coordinator member by entry filename. */
  partFilename: string;
  /** Resolved CDN URL captured at enqueue time so we don't have to
   *  re-resolve when starting the managed download. Not persisted across
   *  restarts (group state is in-memory only). */
  downloadUrl: string;
}

interface HfGroupMeta extends Record<string, unknown> {
  repoId: string;
  primaryFilename: string;
  commitSha: string;
  blobSha256: string;
  sizeBytes: number;
  parts: HfPart[];
  mmprojFilename: string | null;
  splitParts: string[] | null;
  /** MODELS_DIR at the moment the group was enqueued. Used as the finalize-
   *  time guard root so a `setModelsDir()` call mid-download can't invalidate
   *  a group whose part paths were built against the older root. */
  modelsRoot: string;
}

function readHfMeta(meta: Record<string, unknown>): HfGroupMeta {
  return meta as HfGroupMeta;
}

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
 *  enqueues all necessary file downloads as members of an `hf-model` group. */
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

  // Resolve every part up-front so we can validate destinations + collisions
  // BEFORE creating the group / enqueueing any members. Failing here means we
  // never had a group to roll back.
  const parts: HfPart[] = [];
  const token = getHfToken();

  for (const f of filesToDownload) {
    // Final sanity check before any filesystem/URL interpolation — resolveFile
    // also sanitizes, but doing it here too means destPath is safe before we
    // call join().
    sanitizeRfilename(f);
    const resolved = await resolveFile(input.repoId, f, commitSha);
    // Intended final destination — the post-processor moves files here after
    // SHA verification. Namespaced by <owner>_<repo>/ subdir; mkdir-p happens
    // inside the post-processor right before the move so the race between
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

    const partFilename = f.includes("/") ? f.split("/").pop()! : f;
    parts.push({
      filename: f,
      sha256: resolved.blobSha256,
      size: resolved.sizeBytes,
      path: destPath,
      partFilename,
      downloadUrl: resolved.downloadUrl,
    });
  }

  // Find the primary part to seed top-level meta fields used by the
  // group-event relay (e.g. `meta.primaryFilename`).
  const primary = parts.find((p) => p.filename === input.filename) ?? parts[0];

  const coord = downloadCoordinator;
  const groupMeta: HfGroupMeta = {
    repoId: input.repoId,
    primaryFilename: input.filename,
    commitSha,
    blobSha256: primary.sha256,
    sizeBytes: primary.size,
    parts,
    mmprojFilename: mmprojSibling && input.includeMmproj ? mmprojSibling : null,
    splitParts: splitSet ?? null,
    modelsRoot,
  };
  const group = coord.createGroup({ kind: "hf-model", meta: groupMeta });

  const downloadIds: string[] = [];

  try {
    for (const part of parts) {
      // Auth: only send Authorization header if NOT a pre-signed CDN URL.
      // HF's CDN (cdn-lfs.hf.co) signs URLs via query string — adding
      // Authorization on top can 400 the request.
      const shouldAuth = token && !part.downloadUrl.includes("cdn-lfs.hf.co");
      const entry = await coord.startManagedDownload({
        url: part.downloadUrl,
        // Pass only the basename — coordinator strips directory components
        // anyway. The coordinator places files in its own downloadDir; the
        // post-processor moves them to MODELS_DIR after SHA verification.
        filename: part.partFilename,
        extraHeaders: shouldAuth ? { Authorization: `Bearer ${token}` } : undefined,
        groupId: group.id,
        source: "easydl",
        meta: { partFilename: part.partFilename, blobSha256: part.sha256 },
        // Bypass the generic 2 GB download cap (LIMITS.maxDownloadSizeBytes).
        // The install pipeline is the model-portal's official multi-GB download
        // path; modern GGUFs routinely exceed 2 GB. The cap is meant for the
        // generic `download_file` tool, not first-class model installs.
        maxBytes: Number.POSITIVE_INFINITY,
      });
      downloadIds.push(entry.id);
    }
  } catch (err) {
    // Roll back: cancel any members already enqueued so we don't leave orphan
    // EasyDL instances pulling gigabytes with no group record. Cancelling the
    // group transitions it to `error` and fans out to every member.
    await coord.cancelGroup(group.id).catch(() => {});
    throw err;
  }

  coord.registerGroupPostProcessor({ groupId: group.id }, makeHfPostProcessor());

  return { bundleId: group.id, downloadIds, mmprojPrompt };
}

// ── SHA helpers ─────────────────────────────────────────────────────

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

// ── Post-processor factory ───────────────────────────────────────────

/**
 * Build the `hf-model` group post-processor. The coordinator invokes this
 * after every member transitions to `complete`, having already emitted
 * `group:update(verifying)` (which the route-layer relay translates into
 * `download.verifying`). On SHA-mismatch we just throw — the coordinator
 * catches and emits `group:error`, the relay translates it to
 * `download.error`. On success we emit `download.complete` directly because
 * the relay deliberately does NOT bridge `group:complete` (the
 * `installedModel` payload is unique to the post-processor).
 */
function makeHfPostProcessor(): GroupPostProcessor {
  return async (group: DownloadGroup, members: DownloadEntry[]): Promise<void> => {
    const meta = readHfMeta(group.meta);

    // Index members by their on-disk filename so each part can find the
    // coordinator entry that downloaded it.
    const memberByFilename = new Map<string, DownloadEntry>();
    for (const m of members) memberByFilename.set(m.filename, m);

    // Verify and move every part. `part.path` is the intended MODELS_DIR
    // destination; the actual download lives at the coordinator entry's
    // destPath.
    for (const part of meta.parts) {
      // Defense in depth: the filename was sanitized before entering the
      // group, but re-assert that the destination path still lives under
      // MODELS_DIR before rename(). This catches any future regression where
      // part.path could be constructed from an unsanitized source. Use the
      // group's snapshot of MODELS_DIR at enqueue time, not the currently-
      // configured value.
      if (!part.path.startsWith(meta.modelsRoot + sep) && part.path !== meta.modelsRoot) {
        throw new HFFileError(
          `refusing to finalize to path outside group MODELS_DIR root: ${part.path}`,
        );
      }
      const member = memberByFilename.get(part.partFilename);
      const sourcePath = member?.destPath ?? part.path; // fallback (shouldn't happen)
      const ok = await verifyFileSha256(sourcePath, part.sha256);
      if (!ok) {
        try { await unlink(sourcePath); } catch { /* best-effort */ }
        // Don't emit download.error here — let the coordinator's group:error
        // path drive it via the relay (single source of truth, avoids dupes).
        // The throw propagates up, the coordinator catches and emits
        // group:error.
        throw new Error(`SHA256 mismatch on ${part.filename}`);
      }
      // Move (rename) from coordinator downloadDir to MODELS_DIR if different.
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

    const primary = meta.parts.find((p) => p.filename === meta.primaryFilename)!;
    const mmprojPart = meta.mmprojFilename
      ? meta.parts.find((p) => p.filename === meta.mmprojFilename)
      : null;

    // Parse GGUF metadata from the final file
    const ggufMetadata = await parseGgufLocal(primary.path, primary.filename, !!mmprojPart);

    // Auto-create preset using the existing HFPreset shape
    const presetId = presetIdFor(meta.repoId, meta.primaryFilename);
    const repoTail = meta.repoId.split("/").pop() ?? meta.repoId;
    const preset: HFPreset = {
      id: presetId,
      label: `${repoTail} (${ggufMetadata.quantization})`,
      description: `Auto-added from Hugging Face: ${meta.repoId}`,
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
    // companion set. If the group has no split parts, splitPaths is null.
    const splitPaths = meta.splitParts
      ? meta.parts
          .filter((p) => p.filename !== meta.mmprojFilename && p.filename !== meta.primaryFilename)
          .map((p) => p.path)
      : null;

    const installed: InstalledModel = {
      repoId: meta.repoId,
      filename: meta.primaryFilename,
      commitSha: meta.commitSha,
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

    // The relay does NOT bridge group:complete (it can't see installedModel),
    // so this emit is the sole source of `download.complete` for HF bundles.
    modelPortalEvents.emit("download.complete", { bundleId: group.id, installedModel: installed });
  };
}
