/**
 * LogViewer — on-demand tail of the backend log ring.
 *
 * Capture is opt-in. The panel mounts in `idle` and stays there until the
 * user hits Start; only then does it open `GET /api/system/logs/stream` (SSE
 * with `level=`/`tag=`/`convId=`/`q=` filters). Uses `fetch` + `readSSE`
 * rather than EventSource because the server's auth middleware doesn't honor
 * `?token=` outside `/api/media/` — same constraint as `useInstallRun`.
 *
 * The initial `snapshot` event seeds the list oldest-first; subsequent
 * `entry` events prepend (newest-first rendering). The connection pauses
 * when `document.hidden`, mirroring the FinishRatePanel poll. Filter edits
 * while live tear down + re-open the stream so the server-side scan does the
 * work; filter edits while idle just stage the next stream's parameters.
 *
 * Capture intent persists in localStorage (`bonobo.diagnostics.capture`).
 * `live` survives reload — the panel auto-resumes. `paused` collapses to
 * `live` for persistence because the entry buffer lives only in component
 * state, so a remount can't reconstruct a paused-with-buffer view.
 *
 * Layout: full-bleed, no SettingSection wrapper. One tight toolbar carries
 * identity + level pills + status badge + capture controls. A second slim
 * row carries tag pills (scroll-x) + search + reset. The log list flexes
 * into whatever height remains. Footer is a 1-line status strip.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  IconAlertOctagon,
  IconAlertTriangle,
  IconBug,
  IconCheck,
  IconChevronDown,
  IconInfoCircle,
  IconListDetails,
  IconTrash,
  IconPlayerPlay,
  IconPlayerPause,
  IconPlayerStop,
  IconSearch,
  IconX,
  IconFilter,
} from "@tabler/icons-react";
import { apiFetch, fetchJson } from "../../../services/api.js";
import { readSSE } from "../../../services/sse/readSSE.js";
import { OverflowPillAffordance } from "../../shared/OverflowPillAffordance";
import classes from "./LogViewer.module.css";

type LogLevel = "debug" | "info" | "warn" | "error";

interface LogEntry {
  id: number;
  ts: number;
  level: LogLevel;
  tag: string;
  msg: string;
  convId?: string;
}

const ALL_LEVELS: LogLevel[] = ["debug", "info", "warn", "error"];
const LEVEL_ABBR: Record<LogLevel, string> = { debug: "DBG", info: "INF", warn: "WRN", error: "ERR" };
const LEVEL_ICON: Record<LogLevel, typeof IconBug> = {
  debug: IconBug,
  info: IconInfoCircle,
  warn: IconAlertTriangle,
  error: IconAlertOctagon,
};
const DEFAULT_LEVELS: LogLevel[] = ["info", "warn", "error"];
const MAX_RENDERED = 500;

type CaptureState = "idle" | "live" | "paused";

const CAPTURE_STORAGE_KEY = "bonobo.diagnostics.capture";

function loadInitialCapture(): CaptureState {
  try {
    const v = localStorage.getItem(CAPTURE_STORAGE_KEY);
    return v === "live" ? "live" : "idle";
  } catch {
    return "idle";
  }
}

function formatTime(ms: number): string {
  const d = new Date(ms);
  const h = d.getHours().toString().padStart(2, "0");
  const m = d.getMinutes().toString().padStart(2, "0");
  const s = d.getSeconds().toString().padStart(2, "0");
  const ms3 = d.getMilliseconds().toString().padStart(3, "0");
  return `${h}:${m}:${s}.${ms3}`;
}

export function LogViewer() {
  const listRef = useRef<HTMLDivElement>(null);
  const [entries, setEntries] = useState<LogEntry[]>([]);
  const [levels, setLevels] = useState<LogLevel[]>(DEFAULT_LEVELS);
  const [tagFilter, setTagFilter] = useState<string[]>([]);
  const [tagMenuOpen, setTagMenuOpen] = useState(false);
  const tagMenuRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [captureState, setCaptureState] = useState<CaptureState>(loadInitialCapture);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [visibilityTick, setVisibilityTick] = useState(0);

  // Persist intent. `paused` collapses to `live` so reload auto-resumes a
  // session the user clearly meant to keep alive — the paused buffer itself
  // can't survive remount anyway.
  useEffect(() => {
    try {
      const persisted = captureState === "idle" ? "idle" : "live";
      localStorage.setItem(CAPTURE_STORAGE_KEY, persisted);
    } catch { /* localStorage unavailable; in-memory only */ }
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

  // Clear UI state when capture stops. Runs AFTER the SSE effect's cleanup
  // (which sets cancelled=true + aborts the controller), so a late-arriving
  // SSE callback can no longer call setEntries with a stale entry.
  useEffect(() => {
    if (captureState === "idle") {
      setEntries([]);
      setStreamError(null);
      setConnecting(false);
    }
  }, [captureState]);

  const handleClear = useCallback(async () => {
    const res = await apiFetch("/api/system/logs/clear", { method: "POST" });
    if (res.ok) setEntries([]);
  }, []);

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

  // Outside-click + Escape to close the tag popover. Listens at document so
  // a click on any chrome outside the menu dismisses it.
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

  // Client-side filter on top of the SSE buffer. Server-side filtering
  // narrows the stream while `live`; the client filter is the only thing
  // that runs while `paused` (the stream effect early-returns then), and
  // it also catches the few-row race window after a filter change before
  // the re-stream has delivered its fresh snapshot.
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

  const showEmpty = filteredEntries.length === 0;
  const filteredOut = entries.length > 0 && filteredEntries.length === 0;
  const emptyMessage = filteredOut
    ? "No entries match the current filters."
    : captureState === "idle"
      ? "Press Start to tail logs."
      : captureState === "paused"
        ? "Stream paused — resume to tail logs."
        : connecting
          ? "Connecting…"
          : "No entries yet.";

  return (
    <div className={classes.root}>
      {/* ── Toolbar: levels · status · capture controls ──── */}
      <div className={classes.toolbar}>
        <div className={classes.levelGroup}>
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

        <div className={classes.toolbarSpacer} />

        {captureState === "idle" ? (
          <button
            type="button"
            className={classes.iconBtn}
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
                className={classes.iconBtn}
                onClick={handleStart}
                title="Resume stream"
                aria-label="Resume stream"
              >
                <IconPlayerPlay size={12} />
              </button>
            ) : (
              <button
                type="button"
                className={classes.iconBtn}
                onClick={handlePause}
                title="Pause stream"
                aria-label="Pause stream"
              >
                <IconPlayerPause size={12} />
              </button>
            )}
            <button
              type="button"
              className={classes.iconBtn}
              onClick={handleStop}
              title="Stop capturing"
              aria-label="Stop capturing"
            >
              <IconPlayerStop size={12} />
            </button>
          </>
        )}
        <button
          type="button"
          className={classes.iconBtn}
          data-variant="danger"
          onClick={handleClear}
          disabled={entries.length === 0}
          title="Clear log ring"
          aria-label="Clear log ring"
        >
          <IconTrash size={12} />
        </button>
      </div>

      {/* ── Filter bar: tag multi-select popover · search · reset ──── */}
      <div className={classes.filterBar}>
        <IconFilter size={11} className={classes.filterIcon} />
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
            <div className={classes.tagMenuPopover} role="listbox" aria-multiselectable="true">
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
        <div className={classes.filterSpacer} />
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
        {hasNonDefaultFilters && (
          <button
            type="button"
            className={classes.resetFilters}
            onClick={clearAllFilters}
            title="Reset filters"
            aria-label="Reset filters"
          >
            <IconX size={10} />
          </button>
        )}
      </div>

      {streamError && (
        <div className={classes.streamError}>{streamError}</div>
      )}

      {/* ── Log list — flexes to fill remaining viewport height.
              `<OverflowPillAffordance pills={false}>` stamps the scrollbar-
              hide + top/bottom mask-image fades so partially-clipped rows
              dissolve into the chrome instead of hard-cutting. `pills=false`
              because log entries aren't discrete cards — a "{N} more" count
              would be meaningless for a live tail. */}
      <div
        ref={listRef}
        className={classes.list}
        role="log"
        aria-live="polite"
      >
        {showEmpty ? (
          <div className={classes.empty}>
            <IconListDetails
              size={96}
              stroke={1.25}
              className={classes.emptyIcon}
              aria-hidden="true"
            />
            <span className={classes.emptyLabel}>{emptyMessage}</span>
          </div>
        ) : (
          filteredEntries.map((e) => {
            const LevelIcon = LEVEL_ICON[e.level];
            return (
              <div key={e.id} className={classes.row} data-level={e.level}>
                <span className={classes.ts}>{formatTime(e.ts)}</span>
                <span className={classes.level}>
                  <LevelIcon size={10} stroke={2} className={classes.levelIcon} />
                  {LEVEL_ABBR[e.level]}
                </span>
                <span className={classes.tag}>{e.tag}</span>
                {e.convId ? (
                  <span className={classes.convId}>{e.convId.slice(0, 8)}</span>
                ) : (
                  <span className={classes.convId} aria-hidden="true">—</span>
                )}
                <span className={classes.msg}>{e.msg}</span>
              </div>
            );
          })
        )}
        <OverflowPillAffordance containerRef={listRef} pills={false} />
      </div>

      <div className={classes.footer}>
        <span>
          {filteredEntries.length === entries.length
            ? `${entries.length} entries`
            : `${filteredEntries.length}/${entries.length} entries`}
        </span>
        <span className={classes.footerSep}>·</span>
        <span>cap {MAX_RENDERED}</span>
        <span className={classes.footerSep}>·</span>
        <span data-state={captureState}>{captureState}</span>
      </div>
    </div>
  );
}
