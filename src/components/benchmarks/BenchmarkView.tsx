import { useCallback, useEffect, useRef, useState } from "react";
import {
  Badge,
  Button,
  Paper,
  Progress,
  SegmentedControl,
  Table,
  Text,
} from "@mantine/core";
import { IconPlayerPlay, IconPlayerStop } from "@tabler/icons-react";
import type {
  BenchmarkMode,
  BenchmarkEvent,
  BenchmarkResultSummary,
  SummaryEvent,
  TestResultEvent,
} from "../../services/benchmarkService";
import {
  fetchBenchmarkResults,
  streamBenchmarkRun,
} from "../../services/benchmarkService";
import classes from "./BenchmarkView.module.css";

interface ProgressState {
  index: number;
  total: number;
  name: string;
}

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
      .catch((err) => console.warn("[BenchmarkView] failed to load history:", err));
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
        // Refresh history to include new result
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

    // Clear previous state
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

  // Group results by test name for compare mode display
  const isCompare = mode === "compare";
  const testNames = isCompare
    ? [...new Set(results.map((r) => r.name))]
    : [];

  return (
    <div className={classes.container}>
      {/* Run Controls */}
      <div className={classes.controls}>
        <SegmentedControl
          value={mode}
          onChange={(v) => setMode(v as BenchmarkMode)}
          data={[
            { label: "Native", value: "native" },
            { label: "XML", value: "xml" },
            { label: "Compare", value: "compare" },
          ]}
          disabled={running}
          size="xs"
        />
        {running ? (
          <Button
            size="xs"
            color="red"
            variant="light"
            leftSection={<IconPlayerStop size={14} />}
            onClick={handleCancel}
          >
            Cancel
          </Button>
        ) : (
          <Button
            size="xs"
            variant="light"
            leftSection={<IconPlayerPlay size={14} />}
            onClick={handleRun}
          >
            Run Benchmark
          </Button>
        )}
      </div>

      {progress && (
        <div>
          <Text size="xs" c="dimmed" mb={4}>
            {progress.name} ({progress.index}/{progress.total})
          </Text>
          <Progress
            value={(progress.index / progress.total) * 100}
            size="sm"
            animated={running}
          />
        </div>
      )}

      {error && (
        <Text size="sm" c="red">
          {error}
        </Text>
      )}

      {/* Summaries */}
      {summaries.length > 0 && (
        <div>
          {summaries.map((s, i) => (
            <Text key={i} size="xs" c="dimmed">
              {s.mode.toUpperCase()}: {s.passed}/{s.total} passed, avg TTFT {s.avgTtftMs.toFixed(0)}ms, avg {s.avgTokensPerSecond.toFixed(1)} t/s
            </Text>
          ))}
        </div>
      )}

      {/* Live Results Table */}
      {results.length > 0 && (
        <div className={classes.resultsTable}>
          {isCompare ? (
            <Table striped highlightOnHover withTableBorder withColumnBorders>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Test</Table.Th>
                  <Table.Th>Native</Table.Th>
                  <Table.Th>XML</Table.Th>
                  <Table.Th>TTFT Delta</Table.Th>
                  <Table.Th>t/s Delta</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {testNames.map((name) => {
                  const native = results.find((r) => r.name === name && r.mode === "native");
                  const xml = results.find((r) => r.name === name && r.mode === "xml");

                  const ttftDelta = native && xml ? native.ttftMs - xml.ttftMs : null;
                  const tpsDelta = native && xml ? native.tokensPerSecond - xml.tokensPerSecond : null;

                  return (
                    <Table.Tr key={name}>
                      <Table.Td>
                        <Text size="xs">{name}</Text>
                      </Table.Td>
                      <Table.Td>
                        {native ? (
                          <Badge size="xs" color={native.passed ? "green" : "red"}>
                            {native.passed ? "PASS" : "FAIL"}
                          </Badge>
                        ) : (
                          <Text size="xs" c="dimmed">--</Text>
                        )}
                      </Table.Td>
                      <Table.Td>
                        {xml ? (
                          <Badge size="xs" color={xml.passed ? "green" : "red"}>
                            {xml.passed ? "PASS" : "FAIL"}
                          </Badge>
                        ) : (
                          <Text size="xs" c="dimmed">--</Text>
                        )}
                      </Table.Td>
                      <Table.Td>
                        {ttftDelta !== null ? (
                          <Text
                            size="xs"
                            className={
                              ttftDelta < -10
                                ? classes.deltaPositive
                                : ttftDelta > 10
                                  ? classes.deltaNegative
                                  : classes.deltaNeutral
                            }
                          >
                            {ttftDelta > 0 ? "+" : ""}{ttftDelta.toFixed(0)}ms
                          </Text>
                        ) : (
                          <Text size="xs" c="dimmed">--</Text>
                        )}
                      </Table.Td>
                      <Table.Td>
                        {tpsDelta !== null ? (
                          <Text
                            size="xs"
                            className={
                              tpsDelta > 0.5
                                ? classes.deltaPositive
                                : tpsDelta < -0.5
                                  ? classes.deltaNegative
                                  : classes.deltaNeutral
                            }
                          >
                            {tpsDelta > 0 ? "+" : ""}{tpsDelta.toFixed(1)} t/s
                          </Text>
                        ) : (
                          <Text size="xs" c="dimmed">--</Text>
                        )}
                      </Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          ) : (
            <Table striped highlightOnHover withTableBorder>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Test</Table.Th>
                  <Table.Th>Result</Table.Th>
                  <Table.Th>Prompt</Table.Th>
                  <Table.Th>Completion</Table.Th>
                  <Table.Th>TTFT</Table.Th>
                  <Table.Th>t/s</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {results.map((r, i) => (
                  <Table.Tr key={i}>
                    <Table.Td>
                      <Text size="xs">{r.name}</Text>
                    </Table.Td>
                    <Table.Td>
                      <Badge size="xs" color={r.passed ? "green" : "red"}>
                        {r.passed ? "PASS" : "FAIL"}
                      </Badge>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs">{r.promptTokens}</Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs">{r.completionTokens}</Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs">{r.ttftMs.toFixed(0)}ms</Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs">{r.tokensPerSecond.toFixed(1)}</Text>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
        </div>
      )}

      {/* History */}
      {history.length > 0 && (
        <div className={classes.historySection}>
          <Text size="xs" fw={600} mb={4}>
            Previous Runs
          </Text>
          {history.map((h) => {
            const nativeSummary = h.summary.native;
            const xmlSummary = h.summary.xml;
            const passRate = nativeSummary
              ? `${nativeSummary.passed}/${nativeSummary.total}`
              : xmlSummary
                ? `${xmlSummary.passed}/${xmlSummary.total}`
                : `${h.completedTests} tests`;

            return (
              <Paper key={h.filename} p="xs" mb={4} withBorder>
                <Text size="xs" fw={500}>{h.model}</Text>
                <Text size="xs" c="dimmed">
                  {h.timestamp ? new Date(h.timestamp).toLocaleString() : "Unknown date"}
                  {" -- "}
                  {h.mode} -- {passRate}
                  {h.partial ? " (partial)" : ""}
                </Text>
              </Paper>
            );
          })}
        </div>
      )}
    </div>
  );
}
