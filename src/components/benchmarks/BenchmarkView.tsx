import { useCallback, useEffect, useRef, useState } from "react";
import { Text } from "@mantine/core";
import { IconGauge, IconPlayerPlay, IconPlayerStop, IconX } from "@tabler/icons-react";
import { Scrollbar } from "@bonobo/ui";
import type {
  BenchmarkMode,
  BenchmarkEvent,
  BenchmarkResultSummary,
  SummaryEvent,
  TestResultEvent,
} from "../../services/benchmarkService";
import {
  deleteBenchmarkResult,
  fetchBenchmarkResults,
  streamBenchmarkRun,
} from "../../services/benchmarkService";
import classes from "./BenchmarkView.module.css";

interface ProgressState {
  index: number;
  total: number;
  name: string;
}

const MODES: { value: BenchmarkMode; label: string; desc: string }[] = [
  { value: "native", label: "Native", desc: "Tools via OpenAI API body (grammar-constrained)" },
  { value: "xml", label: "XML", desc: "Tools injected into system prompt as XML" },
  { value: "compare", label: "Compare", desc: "Run both modes and show side-by-side deltas" },
];

export function BenchmarkView() {
  const [mode, setMode] = useState<BenchmarkMode>("compare");
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState<TestResultEvent[]>([]);
  const [summaries, setSummaries] = useState<SummaryEvent[]>([]);
  const [progress, setProgress] = useState<ProgressState | null>(null);
  const [history, setHistory] = useState<BenchmarkResultSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Abort in-flight benchmark on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  // Load history on mount
  useEffect(() => {
    fetchBenchmarkResults()
      .then(setHistory)
      .catch(() => {});
  }, []);

  const handleEvent = useCallback((event: BenchmarkEvent) => {
    switch (event.type) {
      case "test_start":
        setProgress({ index: event.index, total: event.total, name: event.name });
        break;
      case "test_result":
        setResults((prev) => [...prev, event]);
        break;
      case "summary":
        setSummaries((prev) => [...prev, event]);
        break;
      case "done":
        fetchBenchmarkResults()
          .then(setHistory)
          .catch(() => {});
        break;
      case "error":
        setError(event.message);
        break;
    }
  }, []);

  const handleRun = useCallback(async () => {
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    setResults([]);
    setSummaries([]);
    setProgress(null);
    setError(null);
    setRunning(true);

    try {
      await streamBenchmarkRun(mode, handleEvent, ctrl.signal);
    } catch (err) {
      if (!ctrl.signal.aborted) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setRunning(false);
      setProgress(null);
      abortRef.current = null;
    }
  }, [mode, handleEvent]);

  const handleCancel = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const handleDelete = useCallback(async (filename: string) => {
    try {
      await deleteBenchmarkResult(filename);
      setHistory((prev) => prev.filter((h) => h.filename !== filename));
    } catch {
      // silently fail — the file may already be gone
    }
  }, []);

  const isCompare = mode === "compare";
  const testNames = isCompare ? [...new Set(results.map((r) => r.name))] : [];

  const noResults = results.length === 0 && !running && !error;

  return (
    <div className={classes.container}>
      {/* ── Controls bar ── */}
      <div className={classes.controlsBar}>
        {MODES.map((m) => (
          <button
            key={m.value}
            className={`${classes.modeBtn} ${mode === m.value ? classes.modeBtnActive : ""} ${running ? classes.modeBtnDisabled : ""}`}
            onClick={() => !running && setMode(m.value)}
          >
            {m.label}
          </button>
        ))}
        <button
          className={`${classes.runBtn} ${running ? classes.runBtnCancel : ""}`}
          onClick={running ? handleCancel : handleRun}
        >
          {running ? (
            <><IconPlayerStop size={11} /> Stop</>
          ) : (
            <><IconPlayerPlay size={11} /> Run</>
          )}
        </button>
      </div>

      {/* ── Mode description ── */}
      <div className={classes.modeDesc}>
        {MODES.find((m) => m.value === mode)?.desc}
      </div>

      {/* ── Progress ── */}
      {progress && (
        <div className={classes.progressBar}>
          <div className={classes.progressLabel}>
            {progress.name} ({progress.index}/{progress.total})
          </div>
          <div className={classes.progressTrack}>
            <div
              className={classes.progressFill}
              style={{ width: `${((progress.index - 1) / progress.total) * 100}%` }}
            />
          </div>
        </div>
      )}

      {/* ── Error ── */}
      {error && (
        <div className={classes.errorBar}>{error}</div>
      )}

      {/* ── Summary lines ── */}
      {summaries.map((s) => (
        <div key={s.mode} className={classes.summaryBar}>
          <span className={classes.summaryLabel}>{s.mode}</span>
          <span>{s.passed}/{s.total} passed</span>
          <span>&middot;</span>
          <span>{s.avgTtftMs.toFixed(0)}ms ttft</span>
          <span>&middot;</span>
          <span>{s.avgTokensPerSecond.toFixed(1)} t/s</span>
        </div>
      ))}

      {/* ── Results ── */}
      <Scrollbar className={classes.resultsList}>
        {noResults ? (
          <div className={classes.empty}>
            <IconGauge size={28} color="var(--mantine-color-gray-6)" />
            <Text size="sm" c="dimmed">No benchmark results</Text>
            <Text size="xs" c="dimmed">Select a mode and click Run</Text>
          </div>
        ) : isCompare ? (
          <>
            {testNames.length > 0 && (
              <div className={classes.compareHeader}>
                <span style={{ flex: 1 }}>Test</span>
                <span style={{ width: 48 }}>TTFT</span>
                <span style={{ width: 48 }}>t/s</span>
              </div>
            )}
            {testNames.map((name) => {
              const native = results.find((r) => r.name === name && r.mode === "native");
              const xml = results.find((r) => r.name === name && r.mode === "xml");
              const ttftDelta = native && xml ? native.ttftMs - xml.ttftMs : null;
              const tpsDelta = native && xml ? native.tokensPerSecond - xml.tokensPerSecond : null;

              return (
                <div key={name} className={classes.compareRow}>
                  <div className={classes.compareTestName}>{name}</div>
                  <div className={classes.compareModes}>
                    {/* Native */}
                    <div className={classes.compareModeCol}>
                      <span className={classes.resultDot} data-status={native ? (native.passed ? "pass" : "fail") : "pending"} />
                      <span className={classes.resultMode} data-mode="native">NAT</span>
                      {native && (
                        <span className={classes.resultTag}>{native.ttftMs.toFixed(0)}ms</span>
                      )}
                      {native && (
                        <span className={classes.resultTag}>{native.tokensPerSecond.toFixed(1)}t/s</span>
                      )}
                      {native && (
                        <span className={classes.resultTag}>{native.promptTokens}tok</span>
                      )}
                    </div>
                    {/* XML */}
                    <div className={classes.compareModeCol}>
                      <span className={classes.resultDot} data-status={xml ? (xml.passed ? "pass" : "fail") : "pending"} />
                      <span className={classes.resultMode} data-mode="xml">XML</span>
                      {xml && (
                        <span className={classes.resultTag}>{xml.ttftMs.toFixed(0)}ms</span>
                      )}
                      {xml && (
                        <span className={classes.resultTag}>{xml.tokensPerSecond.toFixed(1)}t/s</span>
                      )}
                      {xml && (
                        <span className={classes.resultTag}>{xml.promptTokens}tok</span>
                      )}
                    </div>
                    {/* Deltas */}
                    {ttftDelta !== null && (
                      <span className={`${classes.delta} ${ttftDelta < -10 ? classes.deltaPositive : ttftDelta > 10 ? classes.deltaNegative : classes.deltaNeutral}`}>
                        {ttftDelta > 0 ? "+" : ""}{ttftDelta.toFixed(0)}ms
                      </span>
                    )}
                    {tpsDelta !== null && (
                      <span className={`${classes.delta} ${tpsDelta > 0.5 ? classes.deltaPositive : tpsDelta < -0.5 ? classes.deltaNegative : classes.deltaNeutral}`}>
                        {tpsDelta > 0 ? "+" : ""}{tpsDelta.toFixed(1)}t/s
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </>
        ) : (
          results.map((r) => (
            <div key={`${r.name}-${r.mode}`} className={classes.resultRow}>
              <span className={classes.resultDot} data-status={r.passed ? "pass" : "fail"} />
              <span className={classes.resultMode} data-mode={r.mode}>
                {r.mode === "native" ? "NAT" : "XML"}
              </span>
              <span className={classes.resultName}>{r.name}</span>
              <span className={classes.resultTag}>{r.promptTokens}tok</span>
              <span className={classes.resultTag}>{r.ttftMs.toFixed(0)}ms</span>
              <span className={classes.resultTag}>{r.tokensPerSecond.toFixed(1)}t/s</span>
            </div>
          ))
        )}
      </Scrollbar>

      {/* ── History ── */}
      {history.length > 0 && (
        <Scrollbar className={classes.historySection}>
          <div className={classes.historyHeader}>Previous Runs</div>
          {history.map((h) => {
            // Extract short model name from full path (e.g. "/home/.../Qwen3.5-9B-Q8_0.gguf" -> "Qwen3.5-9B-Q8_0")
            const modelName = (h.model ?? "unknown")
              .replace(/^.*\//, "")
              .replace(/\.gguf$/, "");
            return (
              <div key={h.filename} className={classes.historyItem}>
                <span className={classes.resultDot} data-status={h.partial ? "pending" : "pass"} />
                <span className={classes.historyModel}>{modelName}</span>
                <span className={classes.historyMeta}>
                  {h.mode}{h.partial ? " partial" : ""}
                </span>
                <span className={classes.historyMeta}>
                  {h.timestamp ? new Date(h.timestamp).toLocaleDateString() : ""}
                </span>
                <button
                  className={classes.historyDelete}
                  onClick={(e) => { e.stopPropagation(); handleDelete(h.filename); }}
                  title="Delete run"
                >
                  <IconX size={10} />
                </button>
              </div>
            );
          })}
        </Scrollbar>
      )}
    </div>
  );
}
