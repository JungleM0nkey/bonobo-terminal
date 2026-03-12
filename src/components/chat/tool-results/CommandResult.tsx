import { Badge, Box, Group, Stack, Text } from "@mantine/core";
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

export function CommandResult({ text, isError, args }: CommandResultProps) {
  const parsed = parseCommandOutput(text);

  if (!parsed) {
    return (
      <Box className={classes.fallback}>
        {text}
      </Box>
    );
  }

  const { stdout, stderr, exitCode } = parsed;
  const isSuccess = exitCode === 0;
  const outputClass = `${classes.output} ${isError ? classes.errorOutput : ""}`;

  return (
    <Stack gap={6}>
      <Box className={classes.header}>
        <Group gap={6}>
          {exitCode !== null && (
            <Badge
              size="xs"
              color={isSuccess ? "teal" : "red"}
              variant="light"
            >
              exit {exitCode}
            </Badge>
          )}
          {typeof args.command === "string" && args.command && (
            <Text size="xs" c="dimmed" truncate style={{ maxWidth: 200 }}>
              {args.command}
            </Text>
          )}
        </Group>
        <CopyIconButton value={text} size={14} label="Copy output" />
      </Box>

      {stdout && (
        <Box className={outputClass}>
          {stdout}
        </Box>
      )}

      {stderr && (
        <Box>
          <Text className={classes.stderrLabel} mb={2}>stderr</Text>
          <Box className={`${outputClass} ${classes.stderr}`}>
            {stderr}
          </Box>
        </Box>
      )}

      {!stdout && !stderr && exitCode !== null && (
        <Text size="xs" c="dimmed" fs="italic">
          Command completed with no output.
        </Text>
      )}
    </Stack>
  );
}
