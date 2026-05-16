/**
 * DiagnosticsPanel — Settings → Diagnostics tab orchestrator.
 *
 * Replaces the old single-purpose LogViewer with a tree-styled set of
 * collapsible sections (CAPTURE / FILTERS / STREAM HEALTH / FINISH-RATE
 * STATS / LOG RING META / STREAM) that match the visual language used
 * elsewhere in Settings (SSH, TLS, MCP, KB).
 *
 * Capture, filter, and SSE-lifecycle behaviour is preserved verbatim
 * from the previous LogViewer:
 *   - SSE auto-pauses on `document.hidden`
 *   - `paused` collapses to `live` for localStorage persistence
 *   - Filter edits while live tear down + re-open the stream
 *   - Client-side filter runs on top of the server-narrowed stream so
 *     the brief window after a filter change still renders
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  IconActivity,
  IconChartBar,
  IconCheck,
  IconChevronDown,
  IconDatabase,
  IconFilter,
  IconPlayerPause,
  IconPlayerPlay,
  IconPlayerRecord,
  IconPlayerStop,
  IconRefresh,
  IconRotateClockwise,
  IconSearch,
  IconTerminal2,
  IconTrash,
  IconWifi,
  IconX,
} from "@tabler/icons-react";
import { apiFetch, fetchJson } from "../../../services/api.js";
import { readSSE } from "../../../services/sse/readSSE.js";
import { ConfigSection, configSectionClasses } from "../shared/ConfigSection.js";
import { TreeServiceRow } from "../shared/TreeServiceRow.js";
import type { PulseStatus } from "../shared/StatusPulse.js";
import { LogList } from "./LogList.js";
import {
  ALL_LEVELS,
  DEFAULT_LEVELS,
  LEVEL_ABBR,
  LEVEL_ICON,
  MAX_RENDERED,
  type CaptureState,
  type LogEntry,
  type LogLevel,
} from "./logFormat.js";
import classes from "./DiagnosticsPanel.module.css";

const CAPTURE_STORAGE_KEY = "bonobo.diagnostics.capture";

interface FinishRatePayload {
  sampleSize: number;
  completedSampleSize: number;
  maxRoundsHitCount: number;
  emptySynthesisCount: number;
  scaffoldHeuristicCount: number;
}

interface RingMetaPayload {
  capacity: number;
  count: number;
  maxId: number | null;
}

function loadInitialCapture(): CaptureState {
  try {
    const v = localStorage.getItem(CAPTURE_STORAGE_KEY);
    return v === "live" ? "live" : "idle";
  } catch {
    return "idle";
  }
}

function captureStatus(state: CaptureState, hasError: boolean): PulseStatus {
  if (hasError) return "error";
  if (state === "live") return "active";
  if (state === "paused") return "active-offline";
  return "unknown";
}

function pct(num: number, denom: number): string {
  if (denom === 0) return "—";
  return `${Math.round((num / denom) * 100)}%`;
}

export function DiagnosticsPanel() {
  // ── Stream + capture state (preserved from LogViewer) ───────
  const [entries, setEntries] = useState<LogEntry[]>([]);
  const [captureState, setCaptureState] = useState<CaptureState>(loadInitialCapture);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [visibilityTick, setVisibilityTick] = useState(0);

  // ── Filter state ────────────────────────────────────────────
  const [levels, setLevels] = useState<LogLevel[]>(DEFAULT_LEVELS);
  const [tagFilter, setTagFilter] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [tagMenuOpen, setTagMenuOpen] = useState(false);
  const tagMenuRef = useRef<HTMLDivElement>(null);

  // ── Section collapse state. CAPTURE + STREAM open by default; the
  //    rest collapsed so the log gets maximum vertical room on open. ──
  const [captureCollapsed, setCaptureCollapsed] = useState(false);
  const [filtersCollapsed, setFiltersCollapsed] = useState(true);
  const [healthCollapsed, setHealthCollapsed] = useState(true);
  const [finishRateCollapsed, setFinishRateCollapsed] = useState(true);
  const [ringMetaCollapsed, setRingMetaCollapsed] = useState(true);
  const [streamCollapsed, setStreamCollapsed] = useState(false);

  // ── Stub-section data sources ───────────────────────────────
  const [finishRate, setFinishRate] = useState<FinishRatePayload | null>(null);
  const [finishRateLoading, setFinishRateLoading] = useState(false);
  const [finishRateResetting, setFinishRateResetting] = useState(false);
  const [ringMeta, setRingMeta] = useState<RingMetaPayload | null>(null);
  const [ringClearing, setRingClearing] = useState(false);

  // ── Degraded-capability banner ──────────────────────────────
  // Surfaces the no-Ollama beta path: bundle ships without Ollama, this
  // tells the user when embed/summarize aren't bound so they install it.
  const [unboundCaps, setUnboundCaps] = useState<string[]>([]);
  useEffect(() => {
    let cancelled = false;
    fetchJson<{ capabilities: Array<{ capability: string; bound: boolean }> }>(
      "/api/capabilities",
    ).then((data) => {
      if (cancelled || !data) return;
      const requiredForBeta = ["embed", "summarize"];
      const missing = data.capabilities
        .filter((c) => requiredForBeta.includes(c.capability) && !c.bound)
        .map((c) => c.capability);
      setUnboundCaps(missing);
    }).catch(() => { /* 503 or network — assume bound, no banner */ });
    return () => { cancelled = true; };
  }, []);
  const degradedMessage = useMemo(() => {
    if (unboundCaps.length === 0) return null;
    const hasEmbed = unboundCaps.includes("embed");
    const hasSummarize = unboundCaps.includes("summarize");
    if (hasEmbed && hasSummarize) {
      return "Memory and summarization are disabled — install Ollama on the host to enable.";
    }
    if (hasEmbed) {
      return "Embeddings disabled — install Ollama to enable semantic memory.";
    }
    return "Local summarizer disabled — install Ollama for low-latency context aging.";
  }, [unboundCaps]);

  // ── Capture intent persists across reloads (paused → live so the
  //    panel auto-resumes a stream the user clearly meant to keep). ──
  useEffect(() => {
    try {
      const persisted = captureState === "idle" ? "idle" : "live";
      localStorage.setItem(CAPTURE_STORAGE_KEY, persisted);
    } catch { /* localStorage unavailable */ }
  }, [captureState]);

  const refreshTags = useCallback(async () => {
    const data = await fetchJson<{ tags: string[] }>("/api/system/logs/tags");
    if (data) setTags(data.tags);
  }, []);

  useEffect(() => {
    void refreshTags();
    const t = setInterval(refreshTags, 30_000);
    return () => clearInterval(t);
  }, [refreshTags]);

  // Visibility-pause: when the tab is hidden, the SSE effect early-returns
  // and the stream tears down. Tick flips when visibility changes so the
  // effect re-runs and reconnects on refocus.
  useEffect(() => {
    const onVis = () => setVisibilityTick((n) => n + 1);
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  const streamPath = useMemo(() => {
    const params = new URLSearchParams();
    if (levels.length > 0 && levels.length < ALL_LEVELS.length) {
      params.set("level", levels.join(","));
    }
    if (tagFilter.length > 0) params.set("tag", tagFilter.join(","));
    if (query.trim()) params.set("q", query.trim());
    const qs = params.toString();
    return `/api/system/logs/stream${qs ? `?${qs}` : ""}`;
  }, [levels, tagFilter, query]);

  useEffect(() => {
    if (captureState !== "live") return;
    if (document.hidden) return;

    const controller = new AbortController();
    let cancelled = false;
    setStreamError(null);
    setEntries([]);
    setConnecting(true);

    (async () => {
      try {
        const res = await apiFetch(streamPath, { signal: controller.signal });
        if (!res.ok) {
          if (!cancelled) {
            setStreamError(`Stream failed: ${res.status}`);
            setConnecting(false);
          }
          return;
        }
        if (!cancelled) setConnecting(false);
        await readSSE(
          res,
          (eventName, data) => {
            if (cancelled) return;
            if (eventName === "heartbeat") return;
            try {
              if (eventName === "snapshot") {
                const payload = JSON.parse(data) as { entries: LogEntry[] };
                setEntries(payload.entries.slice().reverse().slice(0, MAX_RENDERED));
              } else if (eventName === "entry") {
                const entry = JSON.parse(data) as LogEntry;
                setEntries((prev) => {
                  const next = [entry, ...prev];
                  return next.length > MAX_RENDERED ? next.slice(0, MAX_RENDERED) : next;
                });
              }
            } catch { /* malformed; skip */ }
          },
          { signal: controller.signal },
        );
      } catch (err) {
        if (!cancelled && (err as { name?: string }).name !== "AbortError") {
          setStreamError("Stream disconnected");
          setConnecting(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [streamPath, captureState, visibilityTick]);

  // Reset UI when capture stops. Runs after the SSE effect's cleanup so
  // a late callback can't repopulate entries with a stale row.
  useEffect(() => {
    if (captureState === "idle") {
      setEntries([]);
      setStreamError(null);
      setConnecting(false);
    }
  }, [captureState]);

  // ── Finish-rate polling: 30s while the section is expanded ──
  const refreshFinishRate = useCallback(async () => {
    setFinishRateLoading(true);
    try {
      const data = await fetchJson<FinishRatePayload>("/api/system/finish-rate-stats");
      if (data) setFinishRate(data);
    } finally {
      setFinishRateLoading(false);
    }
  }, []);

  useEffect(() => {
    if (finishRateCollapsed) return;
    void refreshFinishRate();
    const t = setInterval(refreshFinishRate, 30_000);
    return () => clearInterval(t);
  }, [finishRateCollapsed, refreshFinishRate]);

  const handleFinishRateReset = useCallback(async () => {
    setFinishRateResetting(true);
    try {
      await apiFetch("/api/system/finish-rate-stats/reset", { method: "POST" });
      await refreshFinishRate();
    } finally {
      setFinishRateResetting(false);
    }
  }, [refreshFinishRate]);

  // ── Ring meta: fetch when section expanded + after clear ────
  const refreshRingMeta = useCallback(async () => {
    const data = await fetchJson<RingMetaPayload>("/api/system/logs/meta");
    if (data) setRingMeta(data);
  }, []);

  useEffect(() => {
    if (ringMetaCollapsed) return;
    void refreshRingMeta();
  }, [ringMetaCollapsed, refreshRingMeta]);

  const handleClear = useCallback(async () => {
    setRingClearing(true);
    try {
      const res = await apiFetch("/api/system/logs/clear", { method: "POST" });
      if (res.ok) {
        // Server resets both the ring and `knownTags`. Mirror both client-side
        // so a stale tagFilter selection can't silently zero out the next stream.
        setEntries([]);
        setTagFilter([]);
        await Promise.all([refreshRingMeta(), refreshTags()]);
      }
    } finally {
      setRingClearing(false);
    }
  }, [refreshRingMeta, refreshTags]);

  // ── Capture controls ────────────────────────────────────────
  const handleStart = useCallback(() => setCaptureState("live"), []);
  const handlePause = useCallback(() => setCaptureState("paused"), []);
  const handleStop = useCallback(() => setCaptureState("idle"), []);

  const toggleLevel = useCallback((lvl: LogLevel) => {
    setLevels((prev) =>
      prev.includes(lvl) ? prev.filter((l) => l !== lvl) : [...prev, lvl],
    );
  }, []);

  const toggleTag = useCallback((t: string) => {
    setTagFilter((prev) =>
      prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t],
    );
  }, []);

  const clearAllFilters = useCallback(() => {
    setLevels(DEFAULT_LEVELS);
    setTagFilter([]);
    setQuery("");
  }, []);

  const hasNonDefaultFilters =
    levels.length !== DEFAULT_LEVELS.length ||
    !DEFAULT_LEVELS.every((l) => levels.includes(l)) ||
    tagFilter.length > 0 ||
    query.length > 0;

  // Outside-click + Escape close the tag popover.
  useEffect(() => {
    if (!tagMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (tagMenuRef.current && !tagMenuRef.current.contains(e.target as Node)) {
        setTagMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setTagMenuOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [tagMenuOpen]);

  // Client-side filter — covers the brief window after a filter change
  // before the re-streamed snapshot lands, and is the only filter while
  // the SSE effect is short-circuited (paused / hidden / captureState !== live).
  const filteredEntries = useMemo(() => {
    const q = query.trim().toLowerCase();
    const levelsActive = levels.length < ALL_LEVELS.length;
    const tagsActive = tagFilter.length > 0;
    if (!q && !levelsActive && !tagsActive) return entries;
    return entries.filter((e) => {
      if (levelsActive && !levels.includes(e.level)) return false;
      if (tagsActive && !tagFilter.includes(e.tag)) return false;
      if (q) {
        const hay =
          e.msg.toLowerCase() +
          " " +
          e.tag.toLowerCase() +
          (e.convId ? " " + e.convId.toLowerCase() : "");
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [entries, levels, tagFilter, query]);

  const tagSummary =
    tagFilter.length === 0
      ? tags.length === 0 ? "no tags yet" : "All tags"
      : tagFilter.length === 1
        ? tagFilter[0]
        : `${tagFilter.length} tags`;

  const filteredOut = entries.length > 0 && filteredEntries.length === 0;

  // ── Section-level status pulses ─────────────────────────────
  const filtersStatus: PulseStatus = hasNonDefaultFilters ? "active" : "unknown";
  const captureStatusPulse = captureStatus(captureState, !!streamError);
  const streamPulse: PulseStatus =
    captureState === "live" ? "active" : captureState === "paused" ? "active-offline" : "offline";
  const healthPulse: PulseStatus =
    captureState !== "live" ? "unknown" : streamError ? "error" : "connected";
  const finishRatePulse: PulseStatus = finishRate ? "connected" : "unknown";
  const ringMetaPulse: PulseStatus = ringMeta ? "connected" : "unknown";

  // ── Filter summary chips for collapsed FILTERS header ───────
  const filtersSubtitle = useMemo(() => {
    const parts: string[] = [];
    if (levels.length !== ALL_LEVELS.length) {
      parts.push(levels.map((l) => LEVEL_ABBR[l]).join("+") || "none");
    }
    if (tagFilter.length > 0) parts.push(`${tagFilter.length} tag${tagFilter.length === 1 ? "" : "s"}`);
    if (query.trim()) parts.push(`q:"${query.trim()}"`);
    return parts.length > 0 ? parts.join(" · ") : undefined;
  }, [levels, tagFilter, query]);

  return (
    <div className={classes.root}>
      {degradedMessage && (
        <div className={classes.degradedBanner} role="status">
          <span>{degradedMessage}</span>
          <a href="/docs/beta/getting-started.md" target="_blank" rel="noreferrer">
            Setup guide
          </a>
        </div>
      )}
      {/* ── CAPTURE ─────────────────────────────────────────── */}
      <ConfigSection
        icon={<IconPlayerRecord size={12} />}
        title="Capture"
        subtitle={`${entries.length} entries · ${captureState}`}
        status={captureStatusPulse}
        collapsed={captureCollapsed}
        onToggleCollapse={() => setCaptureCollapsed((v) => !v)}
      >
        <div className={configSectionClasses.serviceList}>
          {/* Capture controls live in their own row so the clickable
              buttons don't get trapped inside TreeServiceRow's <button
              disabled> header (a disabled <button> blocks pointer events
              on every child, including nested <button>s). */}
          <div className={`${configSectionClasses.treeRow} ${classes.captureRow}`}>
            <div className={classes.captureLine}>
              <span className={classes.captureIcon}>
                <IconPlayerRecord size={12} />
              </span>
              <span className={classes.captureLabel}>Capture</span>
              <span className={classes.captureChip} data-tone="dimmed">
                {entries.length} entries
              </span>
              <span className={classes.captureChip} data-tone="dimmed">
                cap {MAX_RENDERED}
              </span>
              <span className={classes.captureSpacer} />
              <div className={classes.controlsGroup}>
                {captureState === "idle" ? (
                  <button
                    type="button"
                    className={classes.controlBtn}
                    data-variant="accent"
                    onClick={handleStart}
                    title="Start capturing"
                    aria-label="Start capturing"
                  >
                    <IconPlayerPlay size={12} />
                  </button>
                ) : (
                  <>
                    {captureState === "paused" ? (
                      <button
                        type="button"
                        className={classes.controlBtn}
                        onClick={handleStart}
                        title="Resume stream"
                        aria-label="Resume stream"
                      >
                        <IconPlayerPlay size={12} />
                      </button>
                    ) : (
                      <button
                        type="button"
                        className={classes.controlBtn}
                        onClick={handlePause}
                        title="Pause stream"
                        aria-label="Pause stream"
                      >
                        <IconPlayerPause size={12} />
                      </button>
                    )}
                    <button
                      type="button"
                      className={classes.controlBtn}
                      onClick={handleStop}
                      title="Stop capturing"
                      aria-label="Stop capturing"
                    >
                      <IconPlayerStop size={12} />
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      </ConfigSection>

      {/* ── FILTERS ─────────────────────────────────────────── */}
      <ConfigSection
        icon={<IconFilter size={12} />}
        title="Filters"
        subtitle={filtersSubtitle}
        status={filtersStatus}
        collapsed={filtersCollapsed}
        onToggleCollapse={() => setFiltersCollapsed((v) => !v)}
        headerActions={
          hasNonDefaultFilters ? (
            <button
              type="button"
              className={classes.iconBtn}
              onClick={clearAllFilters}
              title="Reset filters"
              aria-label="Reset filters"
            >
              <IconX size={12} />
            </button>
          ) : undefined
        }
      >
        <div className={configSectionClasses.serviceList}>
          <div className={configSectionClasses.treeRow}>
            <TreeServiceRow
              icon={<IconFilter size={12} />}
              label="Levels"
              metaChips={[
                {
                  key: "count",
                  text: levels.length === ALL_LEVELS.length ? "all" : `${levels.length}/4`,
                  tone: levels.length === ALL_LEVELS.length ? "dimmed" : "blue",
                },
              ]}
              defaultExpanded
            >
              <div className={classes.levelPills}>
                {ALL_LEVELS.map((lvl) => {
                  const active = levels.includes(lvl);
                  const Icon = LEVEL_ICON[lvl];
                  return (
                    <button
                      key={lvl}
                      type="button"
                      className={classes.levelPill}
                      data-level={lvl}
                      data-active={active || undefined}
                      onClick={() => toggleLevel(lvl)}
                    >
                      <Icon size={10} stroke={2} className={classes.levelPillIcon} />
                      {LEVEL_ABBR[lvl]}
                    </button>
                  );
                })}
              </div>
            </TreeServiceRow>
          </div>

          <div className={configSectionClasses.treeRow}>
            <TreeServiceRow
              icon={<IconFilter size={12} />}
              label="Tags"
              metaChips={[
                {
                  key: "tags",
                  text: tagFilter.length === 0 ? "all" : `${tagFilter.length} selected`,
                  tone: tagFilter.length === 0 ? "dimmed" : "blue",
                },
              ]}
              defaultExpanded
            >
              <div className={classes.fieldRow}>
                <div className={classes.tagMenuWrap} ref={tagMenuRef}>
                  <button
                    type="button"
                    className={classes.tagMenuButton}
                    data-active={tagFilter.length > 0 || undefined}
                    data-open={tagMenuOpen || undefined}
                    onClick={() => setTagMenuOpen((v) => !v)}
                    disabled={tags.length === 0}
                    aria-haspopup="listbox"
                    aria-expanded={tagMenuOpen}
                  >
                    <span className={classes.tagMenuSummary}>{tagSummary}</span>
                    <IconChevronDown
                      size={10}
                      className={classes.tagMenuCaret}
                      data-open={tagMenuOpen || undefined}
                    />
                  </button>
                  {tagMenuOpen && tags.length > 0 && (
                    <div
                      className={classes.tagMenuPopover}
                      role="listbox"
                      aria-multiselectable="true"
                    >
                      {tagFilter.length > 0 && (
                        <button
                          type="button"
                          className={classes.tagMenuClear}
                          onClick={() => setTagFilter([])}
                        >
                          <IconX size={10} /> Clear ({tagFilter.length})
                        </button>
                      )}
                      {tags.map((t) => {
                        const checked = tagFilter.includes(t);
                        return (
                          <button
                            key={t}
                            type="button"
                            role="option"
                            aria-selected={checked}
                            className={classes.tagMenuItem}
                            data-checked={checked || undefined}
                            onClick={() => toggleTag(t)}
                          >
                            <span className={classes.tagMenuCheck} aria-hidden="true">
                              {checked && <IconCheck size={10} stroke={2.5} />}
                            </span>
                            <span className={classes.tagMenuLabel}>{t}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </TreeServiceRow>
          </div>

          <div className={configSectionClasses.treeRow}>
            <TreeServiceRow
              icon={<IconSearch size={12} />}
              label="Search"
              metaChips={
                query.trim()
                  ? [{ key: "q", text: `"${query.trim()}"`, tone: "blue" }]
                  : [{ key: "q", text: "none", tone: "dimmed" }]
              }
              defaultExpanded
            >
              <div className={classes.searchWrap}>
                <IconSearch size={11} className={classes.searchIcon} />
                <input
                  type="text"
                  className={classes.searchInput}
                  placeholder="filter…"
                  value={query}
                  onChange={(e) => setQuery(e.currentTarget.value)}
                  spellCheck={false}
                />
              </div>
            </TreeServiceRow>
          </div>
        </div>
      </ConfigSection>

      {/* ── STREAM HEALTH (stub) ────────────────────────────── */}
      <ConfigSection
        icon={<IconWifi size={12} />}
        title="Stream Health"
        subtitle={streamError ?? undefined}
        status={healthPulse}
        collapsed={healthCollapsed}
        onToggleCollapse={() => setHealthCollapsed((v) => !v)}
      >
        <div className={configSectionClasses.serviceList}>
          <div className={configSectionClasses.treeRow}>
            <TreeServiceRow
              icon={<IconActivity size={12} />}
              label="SSE state"
              metaChips={[
                {
                  key: "state",
                  text: connecting ? "connecting" : captureState === "live" ? "tailing" : captureState,
                  tone: captureState === "live" ? "blue" : "dimmed",
                },
                ...(streamError ? [{ key: "err", text: "error", tone: "red" as const }] : []),
              ]}
            />
          </div>
          <div className={configSectionClasses.treeRow}>
            <TreeServiceRow
              icon={<IconWifi size={12} />}
              label="Watchdog"
              metaChips={[{ key: "wd", text: "not wired", tone: "dimmed" }]}
            >
              <div className={classes.stubHint}>
                The Phase A2 stall watchdog publishes a `stream_warning` SSE event
                on the chat channel. A future build of this section will surface
                soft-warn and hard-error counts alongside silent-ms histograms.
              </div>
            </TreeServiceRow>
          </div>
        </div>
      </ConfigSection>

      {/* ── FINISH-RATE STATS ───────────────────────────────── */}
      <ConfigSection
        icon={<IconChartBar size={12} />}
        title="Finish-Rate Stats"
        subtitle={
          finishRate
            ? `${finishRate.completedSampleSize}/${finishRate.sampleSize} completed`
            : finishRateLoading
              ? "loading…"
              : undefined
        }
        status={finishRatePulse}
        collapsed={finishRateCollapsed}
        onToggleCollapse={() => setFinishRateCollapsed((v) => !v)}
        headerActions={
          <>
            <button
              type="button"
              className={classes.iconBtn}
              onClick={() => void refreshFinishRate()}
              title="Refresh stats"
              aria-label="Refresh stats"
              disabled={finishRateLoading}
            >
              <IconRefresh
                size={12}
                className={finishRateLoading ? classes.spin : undefined}
              />
            </button>
            <button
              type="button"
              className={classes.iconBtn}
              data-variant="danger"
              onClick={() => void handleFinishRateReset()}
              title="Reset telemetry ring"
              aria-label="Reset telemetry ring"
              disabled={finishRateResetting}
            >
              <IconRotateClockwise
                size={12}
                className={finishRateResetting ? classes.spin : undefined}
              />
            </button>
          </>
        }
      >
        <div className={configSectionClasses.serviceList}>
          {!finishRate ? (
            <div className={classes.stubHint}>
              {finishRateLoading ? "Fetching telemetry ring…" : "No data yet."}
            </div>
          ) : (
            <>
              <div className={configSectionClasses.treeRow}>
                <TreeServiceRow
                  icon={<IconChartBar size={12} />}
                  label="Sample size"
                  metaChips={[
                    { key: "n", text: `${finishRate.sampleSize}`, tone: "dimmed" },
                    {
                      key: "completed",
                      text: `${finishRate.completedSampleSize} completed`,
                      tone: "blue",
                    },
                  ]}
                />
              </div>
              <div className={configSectionClasses.treeRow}>
                <TreeServiceRow
                  icon={<IconChartBar size={12} />}
                  label="Max rounds hit"
                  metaChips={[
                    { key: "n", text: `${finishRate.maxRoundsHitCount}`, tone: "dimmed" },
                    {
                      key: "pct",
                      text: pct(finishRate.maxRoundsHitCount, finishRate.completedSampleSize),
                      tone:
                        finishRate.completedSampleSize > 0 &&
                        finishRate.maxRoundsHitCount / finishRate.completedSampleSize > 0.1
                          ? "yellow"
                          : "dimmed",
                    },
                  ]}
                />
              </div>
              <div className={configSectionClasses.treeRow}>
                <TreeServiceRow
                  icon={<IconChartBar size={12} />}
                  label="Empty synthesis"
                  metaChips={[
                    { key: "n", text: `${finishRate.emptySynthesisCount}`, tone: "dimmed" },
                    {
                      key: "pct",
                      text: pct(finishRate.emptySynthesisCount, finishRate.completedSampleSize),
                      tone:
                        finishRate.completedSampleSize > 0 &&
                        finishRate.emptySynthesisCount / finishRate.completedSampleSize > 0.1
                          ? "yellow"
                          : "dimmed",
                    },
                  ]}
                />
              </div>
              <div className={configSectionClasses.treeRow}>
                <TreeServiceRow
                  icon={<IconChartBar size={12} />}
                  label="Scaffold heuristic"
                  metaChips={[
                    { key: "n", text: `${finishRate.scaffoldHeuristicCount}`, tone: "dimmed" },
                    {
                      key: "pct",
                      text: pct(finishRate.scaffoldHeuristicCount, finishRate.completedSampleSize),
                      tone: "dimmed",
                    },
                  ]}
                />
              </div>
            </>
          )}
        </div>
      </ConfigSection>

      {/* ── LOG RING META ───────────────────────────────────── */}
      <ConfigSection
        icon={<IconDatabase size={12} />}
        title="Log Ring"
        subtitle={
          ringMeta
            ? `${ringMeta.count}/${ringMeta.capacity} buffered`
            : undefined
        }
        status={ringMetaPulse}
        collapsed={ringMetaCollapsed}
        onToggleCollapse={() => setRingMetaCollapsed((v) => !v)}
        headerActions={
          <>
            <button
              type="button"
              className={classes.iconBtn}
              onClick={() => void refreshRingMeta()}
              title="Refresh ring stats"
              aria-label="Refresh ring stats"
            >
              <IconRefresh size={12} />
            </button>
            <button
              type="button"
              className={classes.iconBtn}
              data-variant="danger"
              onClick={() => void handleClear()}
              disabled={ringClearing || (ringMeta?.count ?? 0) === 0}
              title="Clear log ring"
              aria-label="Clear log ring"
            >
              <IconTrash size={12} />
            </button>
          </>
        }
      >
        <div className={configSectionClasses.serviceList}>
          {!ringMeta ? (
            <div className={classes.stubHint}>Fetching ring stats…</div>
          ) : (
            <>
              <div className={configSectionClasses.treeRow}>
                <TreeServiceRow
                  icon={<IconDatabase size={12} />}
                  label="Capacity"
                  metaChips={[{ key: "cap", text: `${ringMeta.capacity} entries`, tone: "dimmed" }]}
                />
              </div>
              <div className={configSectionClasses.treeRow}>
                <TreeServiceRow
                  icon={<IconDatabase size={12} />}
                  label="Buffered"
                  metaChips={[
                    { key: "count", text: `${ringMeta.count}`, tone: "dimmed" },
                    {
                      key: "pct",
                      text: pct(ringMeta.count, ringMeta.capacity),
                      tone: ringMeta.count / ringMeta.capacity > 0.9 ? "yellow" : "dimmed",
                    },
                  ]}
                />
              </div>
              <div className={configSectionClasses.treeRow}>
                <TreeServiceRow
                  icon={<IconDatabase size={12} />}
                  label="Recorded since boot"
                  metaChips={[
                    {
                      key: "maxid",
                      text: ringMeta.maxId !== null ? `${ringMeta.maxId}` : "—",
                      tone: "dimmed",
                    },
                  ]}
                />
              </div>
              <div className={configSectionClasses.treeRow}>
                <TreeServiceRow
                  icon={<IconFilter size={12} />}
                  label="Known tags"
                  metaChips={[{ key: "n", text: `${tags.length}`, tone: "dimmed" }]}
                />
              </div>
            </>
          )}
        </div>
      </ConfigSection>

      {/* ── STREAM (the live tail) ──────────────────────────── */}
      <div
        className={`${classes.streamSection} ${streamCollapsed ? classes.streamSectionCollapsed : ""}`}
      >
        <ConfigSection
          icon={<IconTerminal2 size={12} />}
          title="Stream"
          subtitle={
            filteredEntries.length === entries.length
              ? undefined
              : `${filteredEntries.length}/${entries.length} match filters`
          }
          status={streamPulse}
          collapsed={streamCollapsed}
          onToggleCollapse={() => setStreamCollapsed((v) => !v)}
        >
          <div className={classes.streamBody}>
            <LogList
              entries={filteredEntries}
              captureState={captureState}
              connecting={connecting}
              streamError={streamError}
              filteredOut={filteredOut}
            />
          </div>
        </ConfigSection>
      </div>

      {/* ── Status footer ─────────────────────────────────── */}
      <div className={classes.footer}>
        <span>
          {filteredEntries.length === entries.length
            ? `${entries.length} entries`
            : `${filteredEntries.length}/${entries.length} entries`}
        </span>
        <span className={classes.footerSep}>·</span>
        <span>cap {MAX_RENDERED}</span>
      </div>
    </div>
  );
}
