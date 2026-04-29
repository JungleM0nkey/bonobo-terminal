import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import {
  HFSearchResponseSchema,
  RepoDetailSchema,
  RepoTreeResponseSchema,
  InspectResponseSchema,
  StartDownloadResponseSchema,
  InstalledModelListSchema,
  ScanResponseSchema,
  UpdateStatusListSchema,
  TokenStatusSchema,
  DownloadRequestSchema,
  HFTokenSetRequestSchema,
  AuthorAvatarSchema,
} from "@bonobo/shared-schemas";
import { LLM_BASE_URL } from "../services/llama/index.js";
import { getErrorMessage } from "../utils/errorMessage.js";
import {
  searchModels,
  getRepoInfo,
  getRepoTree,
  getAuthorAvatar,
  inspectGgufRemote,
  HFAuthError,
  startModelDownload,
  finalizeBundle,
  pauseBundle,
  resumeBundle,
  cancelBundle,
  getBundle,
  findBundleByDownloadId,
  listInstalled,
  deleteInstalled,
  reconcileModels,
  getCachedUpdates,
  checkForUpdates,
  validateToken,
  modelPortalEvents,
  getHfToken,
} from "../services/modelPortal.js";
import { downloadManager, type DownloadEntry } from "../services/downloadManager.js";
import { saveApiKey } from "../services/apiKeyStore.js";
import { HttpError, httpErrorStatus } from "../lib/errors.js";
import { jsonValidated } from "../lib/jsonValidated.js";
import { wireGroupEventRelay } from "./_shared/groupEventRelay.js";

// ---------------------------------------------------------------------------
// Per-bundle download completion tracker
// Wire downloadManager "update" events → progress relay + finalizeBundle.
// Must register on module load so it captures all bundles regardless of which
// SSE client (if any) is connected.
// ---------------------------------------------------------------------------

const bundlePartsCompleted = new Map<string, Set<string>>();

downloadManager.on("update", (entryId: string, entry: DownloadEntry) => {
  const bundle = findBundleByDownloadId(entryId);
  if (!bundle) return;

  // If the bundle was cancelled (or already errored/finalized), drop the
  // update. Without this guard, a stray completion event that arrives AFTER
  // the user calls cancelBundle() can push the doneSet to size N and kick
  // finalizeBundle for an evicted bundle — which then throws "Unknown bundleId".
  // Only "downloading" bundles are eligible for progress relay + finalize.
  if (bundle.status !== "downloading") return;

  // Relay progress to SSE subscribers via modelPortalEvents
  modelPortalEvents.emit("download.progress", {
    bundleId: bundle.bundleId,
    downloadId: entryId,
    filename: bundle.parts.find((p) => p.downloadId === entryId)?.filename ?? bundle.primaryFilename,
    downloaded: entry.downloaded,
    total: entry.total || bundle.sizeBytes,
    speed: entry.speed,
    percent: entry.percent,
    status: (
      entry.status === "complete"
        ? "complete"
        : entry.status === "paused"
          ? "paused"
          : entry.status === "error"
            ? "error"
            : "downloading"
    ) as "downloading" | "paused" | "error" | "complete",
  });

  // If the download failed at the network/IO layer (not SHA verify), surface it
  // as a terminal SSE event and evict the bundle so it doesn't leak.
  if (entry.status === "error") {
    modelPortalEvents.emit("download.error", {
      bundleId: bundle.bundleId,
      downloadId: entryId,
      filename: bundle.parts.find((p) => p.downloadId === entryId)?.filename ?? bundle.primaryFilename,
      error: (entry as { error?: string }).error ?? "Download failed",
      retriable: true,
    });
    bundlePartsCompleted.delete(bundle.bundleId);
    // Proactive bundle eviction to avoid memory leak on flaky downloads.
    // The bundle in modelPortal's Map isn't auto-cleaned on this path.
    cancelBundle(bundle.bundleId).catch(() => {});
    return;
  }

  if (entry.status !== "complete") return;

  // Track per-bundle part completion
  let doneSet = bundlePartsCompleted.get(bundle.bundleId);
  if (!doneSet) {
    doneSet = new Set();
    bundlePartsCompleted.set(bundle.bundleId, doneSet);
  }
  doneSet.add(entryId);

  if (doneSet.size === bundle.downloadIds.length) {
    bundlePartsCompleted.delete(bundle.bundleId);
    finalizeBundle(bundle.bundleId).catch((err) => {
      // finalizeBundle already emits download.error internally; log here as fallback
      console.warn(`[models] finalizeBundle ${bundle.bundleId} threw: ${String(err)}`);
    });
  }
});

// ---------------------------------------------------------------------------
// DownloadCoordinator group-event relay (Task 9)
//
// Wires coord.on("group:update" | "group:error") → modelPortalEvents. Currently
// dead-code in production: no path creates a DownloadGroup at runtime yet.
// Task 10 migrates HF model downloads from Bundle to DownloadGroup, at which
// point this becomes live and the legacy `bundlePartsCompleted` handler above
// is retired.
//
// `download.complete` is emitted by post-processors directly (Task 10) — they
// own the `installedModel` data the coordinator does not see, so the relay
// deliberately does NOT bridge `group:complete`. `download.progress` continues
// to flow through the per-member `update` path above.
// ---------------------------------------------------------------------------

wireGroupEventRelay(downloadManager, modelPortalEvents);

// ---------------------------------------------------------------------------
// Route helpers
// ---------------------------------------------------------------------------

/** Shared HFAuthError handler — sets hint header, returns appropriate status. */
function handleHFAuthError(c: Context, err: HFAuthError) {
  c.header("X-Portal-Needs-Token", err.tokenHint);
  return c.json({ error: err.message }, err.status as 401 | 403 | 429);
}

/** Shared error responder — HFAuthError sets the token-hint header; HttpError
 *  (and legacy status-tagged errors) propagate their status; everything else
 *  falls back to 500. Keeps route catch blocks tidy. */
function respondError(c: Context, err: unknown) {
  if (err instanceof HFAuthError) return handleHFAuthError(c, err);
  const status = httpErrorStatus(err) as ContentfulStatusCode;
  return c.json({ error: getErrorMessage(err) }, status);
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

const modelRoutes = new Hono();

// ── LLM proxy (pre-existing, kept intact) ───────────────────────────────────

// GET /api/models — proxy to ik_llama.cpp /v1/models
modelRoutes.get("/models", async (c) => {
  try {
    const response = await fetch(`${LLM_BASE_URL}/v1/models`);
    if (!response.ok) {
      return c.json({ error: "LLM server unavailable", status: response.status }, 502);
    }
    const data = await response.json();
    return c.json(data);
  } catch (err) {
    return c.json({ error: "Cannot connect to LLM server", details: getErrorMessage(err) }, 502);
  }
});

// ── Task 15: Search & inspect ────────────────────────────────────────────────

// GET /api/models/search?q=&sort=&direction=&limit=&cursor=
const VALID_SORTS = new Set(["trendingScore", "downloads", "likes", "lastModified"]);

modelRoutes.get("/models/search", async (c) => {
  const q = c.req.query("q");
  const sortRaw = c.req.query("sort");
  if (sortRaw !== undefined && !VALID_SORTS.has(sortRaw)) {
    return respondError(c, new HttpError(400, `sort must be one of: ${[...VALID_SORTS].join(", ")}`));
  }
  const sort = sortRaw as "trendingScore" | "downloads" | "likes" | "lastModified" | undefined;
  const limitRaw = c.req.query("limit");
  const limitParsed = limitRaw ? Number(limitRaw) : NaN;
  const limit = Number.isFinite(limitParsed) && limitParsed > 0 ? Math.min(Math.floor(limitParsed), 100) : undefined;
  const cursor = c.req.query("cursor");

  // direction: -1 (desc, default at portal layer) or 1 (asc). Invalid → 400.
  const directionRaw = c.req.query("direction");
  let direction: -1 | 1 | undefined;
  if (directionRaw !== undefined) {
    if (directionRaw === "-1") direction = -1;
    else if (directionRaw === "1") direction = 1;
    else return respondError(c, new HttpError(400, "direction must be -1 or 1"));
  }

  try {
    const results = await searchModels({
      q,
      sort,
      direction,
      limit,
      cursor,
    });
    return jsonValidated(c, HFSearchResponseSchema, results);
  } catch (err) {
    return respondError(c, err);
  }
});

// GET /api/models/repo/:owner/:repo
modelRoutes.get("/models/repo/:owner/:repo", async (c) => {
  const owner = c.req.param("owner");
  const repo = c.req.param("repo");
  const repoId = `${owner}/${repo}`;

  try {
    const info = await getRepoInfo(repoId);
    return jsonValidated(c, RepoDetailSchema, info);
  } catch (err) {
    return respondError(c, err);
  }
});

// GET /api/models/author/:author — author avatar + metadata. Falls back to
// {avatarUrl:null, type:"unknown"} if HF knows neither an org nor a user by
// that name, so the frontend always has a deterministic shape to render.
modelRoutes.get("/models/author/:author", async (c) => {
  const author = c.req.param("author");
  try {
    const info = await getAuthorAvatar(author);
    return jsonValidated(c, AuthorAvatarSchema, info);
  } catch (err) {
    return respondError(c, err);
  }
});

// GET /api/models/repo/:owner/:repo/tree?rev=
modelRoutes.get("/models/repo/:owner/:repo/tree", async (c) => {
  const owner = c.req.param("owner");
  const repo = c.req.param("repo");
  const repoId = `${owner}/${repo}`;
  const rev = c.req.query("rev");

  try {
    const tree = await getRepoTree(repoId, rev);
    return jsonValidated(c, RepoTreeResponseSchema, tree);
  } catch (err) {
    return respondError(c, err);
  }
});

// GET /api/models/inspect?repoId=&filename=
modelRoutes.get("/models/inspect", async (c) => {
  const repoId = c.req.query("repoId");
  const filename = c.req.query("filename");

  if (!repoId || !filename) {
    return c.json({ error: "repoId and filename query params are required" }, 400);
  }

  try {
    // Use getHfToken() for consistency with the rest of the HF API client —
    // all other routes consult this helper rather than reading process.env
    // directly, so /inspect should too.
    const metadata = await inspectGgufRemote(repoId, filename, null, false, getHfToken());
    // Build an InspectResponse-compatible envelope. The route historically
    // returned just the GGUFMetadata payload, but the declared frontend
    // contract (and shared schema) is `{repoId, filename, metadata,
    // suggestedPreset, mmprojCandidates}`. No current frontend caller
    // consumes this endpoint yet; wiring the full shape here aligns the
    // route with Appendix A of the test-suite reliability roadmap so the
    // schema-contract tests exercise a consistent shape.
    const repoTail = repoId.split("/").pop() ?? repoId;
    const presetId = `hf-${repoId.replace(/[/\s]+/g, "-")}-${filename.replace(/[/\s]+/g, "-")}`;
    const body = {
      repoId,
      filename,
      metadata,
      suggestedPreset: {
        id: presetId,
        label: `${repoTail} (${metadata.quantization})`,
        description: `Auto-added from Hugging Face: ${repoId}`,
        modelPath: "",
        contextSize: metadata.contextLength,
        flashAttention: true,
        jinja: false,
        noContextShift: false,
        gpuLayers: 999,
        nativeToolCalling: true,
        vision: metadata.hasVision,
      },
      mmprojCandidates: [] as string[],
    };
    return jsonValidated(c, InspectResponseSchema, body);
  } catch (err) {
    return respondError(c, err);
  }
});

// ── Task 16: Download routes + SSE ──────────────────────────────────────────

// POST /api/models/download
modelRoutes.post("/models/download", async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  const parsed = DownloadRequestSchema.safeParse(body);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const path = first?.path?.join(".") || "<root>";
    return c.json({ error: `Invalid request body: ${path} — ${first?.message ?? "unknown"}` }, 400);
  }

  try {
    const result = await startModelDownload(parsed.data);
    return jsonValidated(c, StartDownloadResponseSchema, result, 201);
  } catch (err) {
    return respondError(c, err);
  }
});

// GET /api/models/download/:bundleId/progress — SSE stream
modelRoutes.get("/models/download/:bundleId/progress", (c) => {
  const bundleId = c.req.param("bundleId");

  // Validate bundle exists before opening SSE
  const bundle = getBundle(bundleId);
  if (!bundle) {
    return c.json({ error: "Bundle not found" }, 404);
  }

  return streamSSE(c, async (stream) => {
    // If bundle already terminal, emit current state and close
    if (bundle.status === "complete" || bundle.status === "error") {
      await stream.writeSSE({
        event: bundle.status === "complete" ? "download.complete" : "download.error",
        data: JSON.stringify({ bundleId }),
      });
      return;
    }

    const listeners = new Map<string, (...args: unknown[]) => void>();
    const events = [
      "download.progress",
      "download.verifying",
      "download.complete",
      "download.error",
    ] as const;

    for (const evt of events) {
      const fn = (payload: unknown) => {
        const p = payload as { bundleId?: string };
        if (p?.bundleId !== bundleId) return;
        stream.writeSSE({ event: evt, data: JSON.stringify(payload) }).catch(() => cleanup());
      };
      listeners.set(evt, fn as (...args: unknown[]) => void);
      modelPortalEvents.on(evt, fn);
    }

    function cleanup() {
      for (const [evt, fn] of listeners) {
        modelPortalEvents.removeListener(evt, fn);
      }
    }

    await new Promise<void>((resolve) => {
      // IMPORTANT: Use .on() + explicit removeListener() (NOT .once()) so we can
      // filter by bundleId. With .once(), an event fired for a DIFFERENT bundle
      // would consume our listener — the early-return on bundleId mismatch would
      // still leave this bundle's stream hanging forever. See regression fix.
      const onDone = (payload: unknown) => {
        const p = payload as { bundleId?: string };
        if (p?.bundleId !== bundleId) return;
        modelPortalEvents.removeListener("download.complete", onDone);
        modelPortalEvents.removeListener("download.error", onDone);
        cleanup();
        resolve();
      };
      modelPortalEvents.on("download.complete", onDone);
      modelPortalEvents.on("download.error", onDone);

      stream.onAbort(() => {
        modelPortalEvents.removeListener("download.complete", onDone);
        modelPortalEvents.removeListener("download.error", onDone);
        cleanup();
        resolve();
      });
    });
  });
});

// POST /api/models/download/:bundleId/pause
modelRoutes.post("/models/download/:bundleId/pause", (c) => {
  const ok = pauseBundle(c.req.param("bundleId"));
  return ok ? c.json({ ok: true }) : c.json({ error: "bundle not found" }, 404);
});

// POST /api/models/download/:bundleId/resume
modelRoutes.post("/models/download/:bundleId/resume", (c) => {
  const ok = resumeBundle(c.req.param("bundleId"));
  return ok ? c.json({ ok: true }) : c.json({ error: "bundle not found" }, 404);
});

// DELETE /api/models/download/:bundleId
modelRoutes.delete("/models/download/:bundleId", async (c) => {
  const ok = await cancelBundle(c.req.param("bundleId"));
  return ok ? c.json({ ok: true }) : c.json({ error: "bundle not found" }, 404);
});

// ── Task 17: Installed + updates + token endpoints ───────────────────────────

// GET /api/models/installed
modelRoutes.get("/models/installed", (c) => {
  return jsonValidated(c, InstalledModelListSchema, listInstalled());
});

// DELETE /api/models/installed/:owner/:repo/:filename
modelRoutes.delete("/models/installed/:owner/:repo/:filename", async (c) => {
  const owner = c.req.param("owner");
  const repo = c.req.param("repo");
  const filename = c.req.param("filename");
  const repoId = `${owner}/${repo}`;

  try {
    await deleteInstalled(repoId, filename);
    return c.json({ ok: true });
  } catch (err) {
    const status = httpErrorStatus(err);
    if (status === 404) return c.json({ error: getErrorMessage(err) }, 404);
    if (status === 409) return c.json({ error: getErrorMessage(err) }, 409);
    return c.json({ error: getErrorMessage(err) }, 500);
  }
});

// POST /api/models/scan
modelRoutes.post("/models/scan", async (c) => {
  try {
    const result = await reconcileModels();
    return jsonValidated(c, ScanResponseSchema, result);
  } catch (err) {
    return respondError(c, err);
  }
});

// GET /api/models/events
//
// Long-lived SSE channel for global (non-bundle-scoped) model-portal events.
// Currently emits the orphan-matcher's per-row promotion events plus a
// single batch summary at the end of each pass. Frontend uses these to
// invalidate the installed list and toast the user without polling.
//
// Distinct from the per-bundle `/models/download/:bundleId/progress` stream,
// which is keyed on a single download. Heartbeat every 25s to keep
// intermediaries from severing the connection.
modelRoutes.get("/models/events", (c) => {
  return streamSSE(c, async (stream) => {
    const HEARTBEAT_MS = 25_000;
    const events = ["orphan.matched", "orphan.batch-complete"] as const;
    const listeners = new Map<string, (...args: unknown[]) => void>();
    let closed = false;

    for (const evt of events) {
      const fn = (payload: unknown) => {
        if (closed) return;
        stream
          .writeSSE({ event: evt, data: JSON.stringify(payload) })
          .catch(() => {/* client gone — onAbort cleans up */});
      };
      listeners.set(evt, fn as (...args: unknown[]) => void);
      modelPortalEvents.on(evt, fn);
    }

    const heartbeat = setInterval(() => {
      if (closed) return;
      void stream
        .writeSSE({ data: "", event: "heartbeat" })
        .catch(() => {/* client gone */});
    }, HEARTBEAT_MS);

    function cleanup() {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      for (const [evt, fn] of listeners) {
        modelPortalEvents.removeListener(evt, fn);
      }
    }

    await new Promise<void>((resolve) => {
      stream.onAbort(() => {
        cleanup();
        resolve();
      });
    });
  });
});

// POST /api/models/match-orphans
//
// Manual rerun of the orphan-matcher pass that fires automatically after a
// scan. Useful when the user copied a file in after the latest scan, or
// when an earlier match attempt failed because HF was unreachable. Walks
// every installed row whose repoId still starts with `local/` and tries to
// promote it to a real HF repo (filename + size + SHA verification).
//
// Returns a summary of outcomes per row. Unlike `/scan`, this is allowed to
// block — match passes are bounded by the number of unmatched orphans, and
// the user explicitly invoked it.
modelRoutes.post("/models/match-orphans", async (c) => {
  try {
    const { matchAllOrphans } = await import("../services/orphanMatcher.js");
    const summary = await matchAllOrphans();
    return c.json(summary);
  } catch (err) {
    return respondError(c, err);
  }
});

// GET /api/models/updates
modelRoutes.get("/models/updates", (c) => {
  return jsonValidated(c, UpdateStatusListSchema, getCachedUpdates());
});

// POST /api/models/updates/check?force=1
modelRoutes.post("/models/updates/check", async (c) => {
  const force = c.req.query("force") === "1";
  try {
    const updates = await checkForUpdates(listInstalled(), force);
    return jsonValidated(c, UpdateStatusListSchema, updates);
  } catch (err) {
    return respondError(c, err);
  }
});

// GET /api/models/hf-token/status
// Response shape: { configured: boolean, valid: boolean | null, username: string | null }
//   configured — token present in env
//   valid      — whoami-v2 succeeded (null if not yet checked, e.g. when no token is set)
//   username   — from whoami-v2 response when valid; null otherwise
modelRoutes.get("/models/hf-token/status", async (c) => {
  const token = process.env.HF_TOKEN?.trim();
  if (!token) {
    return jsonValidated(c, TokenStatusSchema, { configured: false, valid: null, username: null });
  }
  try {
    const { username } = await validateToken(token);
    return jsonValidated(c, TokenStatusSchema, { configured: true, valid: true, username });
  } catch (err) {
    if (err instanceof HFAuthError) {
      // Token is set but invalid — surface that state explicitly so the UI
      // can prompt for a new one instead of silently pretending it's absent.
      return jsonValidated(c, TokenStatusSchema, { configured: true, valid: false, username: null });
    }
    const status = httpErrorStatus(err) as ContentfulStatusCode;
    return c.json({ error: getErrorMessage(err) }, status);
  }
});

// PUT /api/models/hf-token
modelRoutes.put("/models/hf-token", async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  const parsed = HFTokenSetRequestSchema.safeParse(body);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const path = first?.path?.join(".") || "<root>";
    return c.json({ error: `Invalid request body: ${path} — ${first?.message ?? "unknown"}` }, 400);
  }

  try {
    const { username, tier } = await validateToken(parsed.data.token.trim());
    saveApiKey("HF_TOKEN", parsed.data.token.trim());
    process.env.HF_TOKEN = parsed.data.token.trim();
    return c.json({ ok: true, username, tier });
  } catch (err) {
    return respondError(c, err);
  }
});

// DELETE /api/models/hf-token
modelRoutes.delete("/models/hf-token", (c) => {
  saveApiKey("HF_TOKEN", "");
  delete process.env.HF_TOKEN;
  return c.json({ ok: true });
});

export { modelRoutes };
