import { useState, useMemo } from "react";
import { Badge, Box, Group, UnstyledButton } from "@mantine/core";
import { CopyIconButton } from "../shared/CopyIconButton";
import classes from "./RunCodeResult.module.css";

interface RunCodeResultProps {
  text: string;
  isError: boolean;
  args: Record<string, unknown>;
}

interface OutputFile {
  name: string;
  path: string;
  size: number;
}

interface ParsedRunCode {
  exit_code: number;
  stdout: string;
  stderr: string;
  duration_ms: number;
  output_files: OutputFile[];
  timeout: boolean;
  stdout_truncated: boolean;
  stderr_truncated: boolean;
}

const COLLAPSE_THRESHOLD = 15;

function countLines(text: string): number {
  return text ? text.split("\n").length : 0;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function tryParse(text: string): ParsedRunCode | null {
  try {
    const obj = JSON.parse(text);
    if (typeof obj.exit_code !== "number") return null;
    return {
      exit_code: obj.exit_code,
      stdout: obj.stdout ?? "",
      stderr: obj.stderr ?? "",
      duration_ms: obj.duration_ms ?? 0,
      output_files: Array.isArray(obj.output_files) ? obj.output_files : [],
      timeout: obj.timeout ?? false,
      stdout_truncated: obj.stdout_truncated ?? false,
      stderr_truncated: obj.stderr_truncated ?? false,
    };
  } catch {
    return null;
  }
}

export function RunCodeResult({ text, isError, args }: RunCodeResultProps) {
  const parsed = useMemo(() => tryParse(text), [text]);
  const language = typeof args.language === "string" ? args.language : "";

  if (!parsed) {
    return (
      <Box className={classes.fallback} data-error={isError || undefined}>
        {text}
      </Box>
    );
  }

  const { exit_code, stdout, stderr, duration_ms, output_files, timeout, stdout_truncated, stderr_truncated } = parsed;
  const isSuccess = exit_code === 0 && !timeout;
  const totalLines = countLines(stdout) + countLines(stderr);
  const canCollapse = totalLines > COLLAPSE_THRESHOLD;
  const [expanded, setExpanded] = useState(!canCollapse);

  const bodyClass = [
    classes.body,
    isError || exit_code !== 0 ? classes.errorBody : "",
    timeout ? classes.timeoutBody : "",
  ].filter(Boolean).join(" ");

  return (
    <Box className={classes.root}>
      <Box className={classes.header}>
        <Group gap={6} style={{ flex: 1, minWidth: 0 }}>
          <Badge size="xs" color={isSuccess ? "teal" : timeout ? "yellow" : "red"} variant="light">
            {timeout ? "timeout" : `exit ${exit_code}`}
          </Badge>
          {language && <span className={classes.langLabel}>{language}</span>}
          {stdout_truncated && <span className={classes.warningBadge}>truncated</span>}
        </Group>
        <div className={classes.meta}>
          {duration_ms > 0 && <span>{formatDuration(duration_ms)}</span>}
          <CopyIconButton value={stdout || stderr || text} size={12} label="Copy output" />
        </div>
      </Box>

      <Box className={bodyClass}>
        {stdout && (
          <Box
            className={classes.output}
            data-collapsed={!expanded && canCollapse ? true : undefined}
          >
            {stdout}
          </Box>
        )}

        {stderr && (
          <Box
            className={`${classes.output} ${classes.stderr}`}
            data-collapsed={!expanded && canCollapse && !stdout ? true : undefined}
          >
            {stderr_truncated && <span className={classes.warningBadge}>stderr truncated</span>}
            {"\n"}
            {stderr}
          </Box>
        )}

        {!stdout && !stderr && (
          <div className={classes.emptyMsg}>
            Script completed with no output.
          </div>
        )}
      </Box>

      {canCollapse && (
        <div className={classes.expandRow}>
          <UnstyledButton
            className={classes.expandBtn}
            onClick={() => setExpanded((e) => !e)}
          >
            {expanded ? "Collapse" : `Show all ${totalLines} lines`}
          </UnstyledButton>
        </div>
      )}

      {output_files.length > 0 && (
        <div className={classes.filesSection}>
          <div className={classes.filesLabel}>Output files</div>
          {output_files.map((f) => (
            <div key={f.name} className={classes.fileRow}>
              <span className={classes.fileName}>{f.name}</span>
              <span className={classes.fileSize}>{formatBytes(f.size)}</span>
            </div>
          ))}
        </div>
      )}
    </Box>
  );
}
