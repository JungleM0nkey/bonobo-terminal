import { useState } from "react";
import { Badge, Box, Group, UnstyledButton } from "@mantine/core";
import { CopyIconButton } from "../shared/CopyIconButton";
import classes from "./CommandResult.module.css";

interface CommandResultProps {
  text: string;
  isError: boolean;
  args: Record<string, unknown>;
}

interface ParsedCommand {
  stdout: string;
  stderr: string;
  exitCode: number | null;
}

const EXIT_CODE_RE = /^\[exit code: (\d+)\]$/;
const STDERR_PREFIX = "[stderr] ";
const COLLAPSE_THRESHOLD = 15;

function parseCommandOutput(text: string): ParsedCommand | null {
  try {
    const lines = text.split("\n");
    const stdoutLines: string[] = [];
    const stderrLines: string[] = [];
    let exitCode: number | null = null;

    for (const line of lines) {
      const exitMatch = EXIT_CODE_RE.exec(line.trim());
      if (exitMatch) {
        exitCode = parseInt(exitMatch[1]!, 10);
        continue;
      }

      if (line.startsWith(STDERR_PREFIX)) {
        stderrLines.push(line.slice(STDERR_PREFIX.length));
      } else {
        stdoutLines.push(line);
      }
    }

    const stdout = stdoutLines.join("\n").trimEnd();
    const stderr = stderrLines.join("\n").trimEnd();

    return { stdout, stderr, exitCode };
  } catch {
    return null;
  }
}

function countLines(text: string): number {
  if (!text) return 0;
  return text.split("\n").length;
}

export function CommandResult({ text, isError, args }: CommandResultProps) {
  const parsed = parseCommandOutput(text);
  const command = typeof args.command === "string" ? args.command : "";

  if (!parsed) {
    return (
      <Box className={classes.fallback}>
        {text}
      </Box>
    );
  }

  const { stdout, stderr, exitCode } = parsed;
  const isSuccess = exitCode === 0;
  const totalLines = countLines(stdout) + countLines(stderr);
  const canCollapse = totalLines > COLLAPSE_THRESHOLD;
  const [expanded, setExpanded] = useState(!canCollapse);

  const bodyClass = `${classes.body} ${isError ? classes.errorBody : ""}`;

  return (
    <Box className={classes.root}>
      <Box className={classes.header}>
        <Group gap={6} style={{ flex: 1, minWidth: 0 }}>
          {exitCode !== null && (
            <Badge size="xs" color={isSuccess ? "teal" : "red"} variant="light">
              exit {exitCode}
            </Badge>
          )}
          {command && (
            <span className={classes.command}>
              <span className={classes.commandPrefix}>$</span>
              {command}
            </span>
          )}
        </Group>
        <CopyIconButton value={stdout || stderr || text} size={14} label="Copy output" />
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
            {stderr}
          </Box>
        )}

        {!stdout && !stderr && exitCode !== null && (
          <div className={classes.emptyMsg}>
            Command completed with no output.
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
    </Box>
  );
}
