/**
 * SpeedTestModal — modal for running speed tests and viewing history.
 *
 * Embeds InferenceTuning for parameter tweaking and shows a persistent
 * history table of all past speed tests with config snapshots.
 */
import { useState, useEffect, useCallback, useRef, Fragment } from "react";
import { Modal, Button } from "@bonobo/ui";
import { Loader, Text, ActionIcon, Tooltip } from "@bonobo/ui";
import { IconGauge, IconTrash, IconChevronRight, IconWand, IconRefresh } from "@tabler/icons-react";
import { apiFetch } from "../../../services/api";
import { useUIStore } from "../../../stores/uiStore.js";
import { Scrollbar } from "@bonobo/ui";
import { InferenceTuning } from "./InferenceTuning";
import { ModelAvatar } from "../../shared/ModelAvatar.js";
import classes from "./SpeedTestModal.module.css";

interface ConfigSnapshot {
  gpuLayers?: number;
  autoFit?: boolean;
  fitMargin?: number;
  cpuMoe?: boolean;
  contextSize?: number;
  batchSize?: number;
  ubatchSize?: number;
  cacheTypeK?: string;
  cacheTypeV?: string;
  cacheRam?: number;
  threads?: number;
  parallelSlots?: number;
  flashAttention?: boolean;
  specType?: string;
  specNgramSizeN?: number;
  draftMin?: number;
  draftMax?: number;
  nativeToolCalling?: boolean;
  thinkingBudget?: number;
}

interface SpeedTestRecord {
  id: number;
  presetId: string;
  presetLabel: string;
  tokensPerSecond: number;
  ttftMs: number;
  completionTokens: number;
  promptTokens: number;
  totalMs: number;
  configSnapshot: ConfigSnapshot;
  createdAt: string;
}

interface Props {
  opened: boolean;
  onClose: () => void;
  presetId: string;
  presetLabel: string;
  presetAvatarAuthor?: string | null;
  isRunning: boolean;
  onRestartNeeded: () => void;
  /** Called when a new speed test completes, with the latest t/s. */
  onSpeedMeasured?: (presetId: string, tokensPerSecond: number) => void;
}

/** Format config snapshot into readable key-value pairs. */
function formatConfig(snap: ConfigSnapshot): { key: string; val: string }[] {
  const entries: { key: string; val: string }[] = [];
  if (snap.gpuLayers != null) entries.push({ key: "gpu_layers", val: String(snap.gpuLayers) });
  if (snap.autoFit) entries.push({ key: "auto_fit", val: "on" });
  if (snap.fitMargin != null) entries.push({ key: "fit_margin", val: `${snap.fitMargin} MiB` });
  if (snap.cpuMoe) entries.push({ key: "cpu_moe", val: "on" });
  if (snap.contextSize != null) entries.push({ key: "ctx", val: snap.contextSize >= 1024 ? `${snap.contextSize / 1024}K` : String(snap.contextSize) });
  if (snap.batchSize != null) entries.push({ key: "batch", val: String(snap.batchSize) });
  if (snap.ubatchSize != null) entries.push({ key: "ubatch", val: String(snap.ubatchSize) });
  if (snap.cacheTypeK) entries.push({ key: "kv_k", val: snap.cacheTypeK });
  if (snap.cacheTypeV) entries.push({ key: "kv_v", val: snap.cacheTypeV });
  if (snap.cacheRam != null) entries.push({ key: "cache_ram", val: snap.cacheRam === -1 ? "unlimited" : snap.cacheRam === 0 ? "off" : `${snap.cacheRam} MiB` });
  if (snap.threads != null) entries.push({ key: "threads", val: String(snap.threads) });
  if (snap.parallelSlots != null) entries.push({ key: "slots", val: String(snap.parallelSlots) });
  if (snap.flashAttention != null) entries.push({ key: "flash_attn", val: snap.flashAttention ? "on" : "off" });
  if (snap.specType) entries.push({ key: "spec", val: snap.specType });
  if (snap.specNgramSizeN != null) entries.push({ key: "ngram_n", val: String(snap.specNgramSizeN) });
  if (snap.draftMin != null) entries.push({ key: "draft_min", val: String(snap.draftMin) });
  if (snap.draftMax != null) entries.push({ key: "draft_max", val: String(snap.draftMax) });
  if (snap.nativeToolCalling != null) entries.push({ key: "tools", val: snap.nativeToolCalling ? "native" : "xml" });
  if (snap.thinkingBudget != null) entries.push({ key: "think", val: snap.thinkingBudget === -1 ? "unlimited" : String(snap.thinkingBudget) });
  return entries;
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const isToday = d.toDateString() === now.toDateString();
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const isYesterday = d.toDateString() === yesterday.toDateString();

  const time = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  if (isToday) return `today ${time}`;
  if (isYesterday) return `yesterday ${time}`;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" }) + ` ${time}`;
}

export function SpeedTestModal({ opened, onClose, presetId, presetLabel, presetAvatarAuthor, isRunning, onRestartNeeded, onSpeedMeasured }: Props) {
  const llamaStatus = useUIStore((s) => s.llamaStatus);
  const [history, setHistory] = useState<SpeedTestRecord[]>([]);
  const [running, setRunning] = useState(false);
  const [newRecordId, setNewRecordId] = useState<number | null>(null);
  const [expandedConfig, setExpandedConfig] = useState<number | null>(null);
  const [tuning, setTuning] = useState(false);
  const [tuneResult, setTuneResult] = useState<{ suggestions: Record<string, unknown>; reasoning: Record<string, string>; summary: string; currentConfig: Record<string, unknown> } | null>(null);
  const [tuneApplied, setTuneApplied] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [hasRollback, setHasRollback] = useState(false);
  /** Ref to InferenceTuning's refresh callback — used after auto-tune apply to sync state. */
  const tuningRefreshRef = useRef<(() => void) | null>(null);

  const fetchHistory = useCallback(async () => {
    if (!presetId) return;
    try {
      const res = await apiFetch(`/api/llama/speed-tests/${encodeURIComponent(presetId)}`);
      if (res.ok) setHistory(await res.json());
    } catch { /* ignore */ }
  }, [presetId]);

  const checkRollback = useCallback(async () => {
    if (!presetId) return;
    try {
      const res = await apiFetch(`/api/llama/overrides/${encodeURIComponent(presetId)}/rollback`);
      if (res.ok) {
        const data = await res.json();
        setHasRollback(data.hasRollback);
      }
    } catch { /* ignore */ }
  }, [presetId]);

  useEffect(() => {
    if (opened) { fetchHistory(); checkRollback(); }
  }, [opened, fetchHistory, checkRollback]);

  const handleRun = useCallback(async () => {
    if (running || llamaStatus !== "running") return;
    setRunning(true);
    setNewRecordId(null);
    try {
      const res = await apiFetch("/api/llama/speed-test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ presetId }),
      });
      if (res.ok) {
        const record: SpeedTestRecord = await res.json();
        setHistory((prev) => [record, ...prev]);
        setNewRecordId(record.id);
        onSpeedMeasured?.(presetId, record.tokensPerSecond);
      }
    } catch { /* ignore */ }
    finally { setRunning(false); }
  }, [running, llamaStatus, presetId, onSpeedMeasured]);

  const handleDelete = useCallback(async (id: number) => {
    try {
      await apiFetch(`/api/llama/speed-tests/${id}`, { method: "DELETE" });
      setHistory((prev) => prev.filter((r) => r.id !== id));
    } catch { /* ignore */ }
  }, []);

  const handleAutoTune = useCallback(async () => {
    if (tuning) return;
    setTuning(true);
    setTuneResult(null);
    setErrorMsg(null);
    try {
      const res = await apiFetch("/api/llama/auto-tune", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ presetId }),
      });
      if (res.ok) {
        const data = await res.json();
        setTuneResult(data);
      } else {
        const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
        setErrorMsg(data.error ?? `Auto-tune failed (${res.status})`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Auto-tune request failed");
    }
    finally { setTuning(false); }
  }, [tuning, presetId]);

  const handleApplyTune = useCallback(async () => {
    if (!tuneResult?.suggestions || !presetId) return;
    setErrorMsg(null);
    try {
      // PATCH merges into existing overrides (preserves manual sampling tweaks etc.)
      const res = await apiFetch(`/api/llama/overrides/${presetId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(tuneResult.suggestions),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
        setErrorMsg(data.error ?? `Failed to apply (${res.status})`);
        return;
      }
      setTuneResult(null);
      setTuneApplied(true);
      setHasRollback(true);
      // Signal InferenceTuning to re-fetch so its local state stays in sync
      tuningRefreshRef.current?.();
      onRestartNeeded();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to apply suggestions");
    }
  }, [tuneResult, presetId, onRestartNeeded]);

  const handleResetDefaults = useCallback(async () => {
    if (!presetId) return;
    try {
      await apiFetch(`/api/llama/overrides/${presetId}`, { method: "DELETE" });
      setTuneApplied(false);
      onRestartNeeded();
    } catch { /* ignore */ }
  }, [presetId, onRestartNeeded]);

  const handleRollback = useCallback(async () => {
    if (!presetId) return;
    setErrorMsg(null);
    try {
      const res = await apiFetch(`/api/llama/overrides/${encodeURIComponent(presetId)}/rollback`, {
        method: "POST",
      });
      if (res.ok) {
        setHasRollback(false);
        setTuneApplied(false);
        tuningRefreshRef.current?.();
        onRestartNeeded();
      } else {
        const data = await res.json().catch(() => ({ error: "Rollback failed" }));
        setErrorMsg(data.error);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Rollback failed");
    }
  }, [presetId, onRestartNeeded]);

  const toggleConfig = (id: number) => {
    setExpandedConfig((prev) => prev === id ? null : id);
  };

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={
        <Text size="sm" fw={600} ff="var(--font-mono)" style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
          <ModelAvatar avatarAuthor={presetAvatarAuthor} presetLabel={presetLabel} size={16} />
          Speed Test — {presetLabel}
        </Text>
      }
      size="xl"
      radius={0}
      classNames={{ body: classes.modalBody }}
    >
      <div className={classes.content}>
        {/* ── Run section (top bar) ── */}
        <div className={classes.runSection}>
          <Tooltip
            label={llamaStatus !== "running" ? `Model is ${llamaStatus} — start it first` : ""}
            disabled={llamaStatus === "running"}
          >
            <span>
              <Button
                className={classes.runBtn}
                size="compact-sm"
                variant="light"
                leftSection={running ? <Loader size={12} /> : <IconGauge size={14} />}
                onClick={handleRun}
                disabled={running || llamaStatus !== "running"}
              >
                {running ? "Running (3 passes)..." : "Run Speed Test"}
              </Button>
            </span>
          </Tooltip>
          {history.length > 0 && !running && (
            <span className={classes.lastResult}>
              latest: <span className={classes.lastResultSpeed}>{history[0].tokensPerSecond} t/s</span>
              <span>{history[0].ttftMs}ms TTFT</span>
            </span>
          )}
        </div>

        {/* ── Two-column body ── */}
        <div className={classes.columns}>
          {/* Left: History */}
          <Scrollbar className={classes.leftCol} style={{ height: "auto" }}>
            <div className={classes.historySection}>
              <div className={classes.historyHeader}>
                <span className={classes.historyLabel}>History</span>
                <span className={classes.historyCount}>{history.length} test{history.length !== 1 ? "s" : ""}</span>
              </div>

              {history.length === 0 ? (
                <div className={classes.empty}>
                  <Text size="xs" c="dimmed" ff="var(--font-mono)">
                    No speed tests yet
                  </Text>
                  <Text size="xs" c="dimmed" ff="var(--font-mono)">
                    Run a speed test to measure inference speed
                  </Text>
                </div>
              ) : (
                <table className={classes.table}>
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Speed</th>
                      <th>TTFT</th>
                      <th>Tokens</th>
                      <th>Duration</th>
                      <th>Config</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.map((r) => {
                      const configEntries = formatConfig(r.configSnapshot);
                      const isExpanded = expandedConfig === r.id;
                      return (
                        <Fragment key={r.id}>
                          <tr className={r.id === newRecordId ? classes.newRow : undefined}>
                            <td className={classes.dateCell}>{formatDate(r.createdAt)}</td>
                            <td className={classes.speedCell}>{r.tokensPerSecond} t/s</td>
                            <td>{r.ttftMs}ms</td>
                            <td>{r.completionTokens}/{r.promptTokens}</td>
                            <td>{(r.totalMs / 1000).toFixed(1)}s</td>
                            <td>
                              {configEntries.length > 0 && (
                                <button
                                  type="button"
                                  className={classes.configToggle}
                                  onClick={() => toggleConfig(r.id)}
                                >
                                  <IconChevronRight
                                    size={10}
                                    className={classes.configChevron}
                                    data-open={isExpanded || undefined}
                                  />
                                  {configEntries.length}
                                </button>
                              )}
                            </td>
                            <td className={classes.actionsCell}>
                              <Tooltip label="Delete" withArrow>
                                <ActionIcon
                                  size="xs"
                                  variant="subtle"
                                  color="gray"
                                  className={classes.deleteBtn}
                                  onClick={() => handleDelete(r.id)}
                                >
                                  <IconTrash size={12} />
                                </ActionIcon>
                              </Tooltip>
                            </td>
                          </tr>
                          {isExpanded && (
                            <tr className={classes.configRow}>
                              <td colSpan={7}>
                                <div className={classes.configGrid}>
                                  {configEntries.map((e) => (
                                    <span key={e.key}>
                                      <span className={classes.configKey}>{e.key}=</span>
                                      <span className={classes.configVal}>{e.val}</span>
                                    </span>
                                  ))}
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </Scrollbar>

          {/* Right: Tuning parameters */}
          <div className={classes.rightCol}>
            <div className={classes.rightColHeader}>
              <span className={classes.rightColHeaderLabel}>Tuning</span>
              <Tooltip label={tuning ? "Analyzing..." : "Auto-Tune (LLM-powered)"} withArrow>
                <ActionIcon
                  size="xs"
                  variant="subtle"
                  color="violet"
                  className={classes.autoTuneIconBtn}
                  onClick={handleAutoTune}
                  disabled={tuning}
                  loading={tuning}
                >
                  <IconWand size={12} />
                </ActionIcon>
              </Tooltip>
              {tuneResult && Object.keys(tuneResult.suggestions).length > 0 && (
                <Button size="compact-xs" variant="light" color="violet" radius={0} onClick={handleApplyTune}>
                  Apply & Restart
                </Button>
              )}
              {tuneApplied && !tuneResult && (
                <Tooltip label="Reset to model defaults" withArrow>
                  <ActionIcon
                    size="xs"
                    variant="subtle"
                    color="gray"
                    className={classes.autoTuneIconBtn}
                    onClick={handleResetDefaults}
                  >
                    <IconRefresh size={12} />
                  </ActionIcon>
                </Tooltip>
              )}
              {hasRollback && llamaStatus === "error" && (
                <Tooltip label="Restore config from before auto-tune" withArrow>
                  <Button size="compact-xs" variant="light" color="red" radius={0} onClick={handleRollback}>
                    Rollback
                  </Button>
                </Tooltip>
              )}
            </div>
            {errorMsg && (
              <Text size="xs" c="red" ff="var(--font-mono)" px="xs" py={4}>
                {errorMsg}
              </Text>
            )}
            <Scrollbar className={classes.rightColScroll} style={{ height: "auto" }}>
              <InferenceTuning
                presetId={presetId}
                isRemote={false}
                isRunning={isRunning}
                onRestartNeeded={onRestartNeeded}
                headless
                suggestedChanges={tuneResult?.suggestions}
                suggestedFromConfig={tuneResult?.currentConfig}
                onRefreshRef={tuningRefreshRef}
              />
            </Scrollbar>
          </div>
        </div>
      </div>
    </Modal>
  );
}
