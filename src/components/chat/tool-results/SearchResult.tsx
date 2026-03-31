import { useMemo } from "react";
import { Box, Text } from "@mantine/core";
import { PathChip } from "../shared/PathChip";
import classes from "./SearchResult.module.css";

interface MatchLine {
  lineNum: number;
  content: string;
}

interface FileGroup {
  filePath: string;
  matches: MatchLine[];
}

const RIPGREP_LINE = /^(.+?):(\d+)[:-]\s?(.*)$/;

function parseRipgrepOutput(text: string): FileGroup[] | null {
  const rawLines = text.split("\n");
  const groups: FileGroup[] = [];
  let current: FileGroup | null = null;

  for (const line of rawLines) {
    if (line === "--" || line.trim() === "") {
      current = null;
      continue;
    }

    const match = line.match(RIPGREP_LINE);
    if (!match) continue;

    const [, filePath, lineNumStr, content] = match;
    const lineNum = parseInt(lineNumStr, 10);

    if (!current || current.filePath !== filePath) {
      current = { filePath, matches: [] };
      groups.push(current);
    }

    current.matches.push({ lineNum, content });
  }

  return groups.length > 0 ? groups : null;
}

function isFilesOnlyOutput(text: string): boolean {
  const lines = text.split("\n").filter((l) => l.trim() !== "");
  if (lines.length === 0) return false;
  return lines.every((l) => !l.includes(":") || /^[^\s:]+$/.test(l));
}

function highlightPattern(content: string, pattern: string): React.ReactNode[] {
  if (!pattern) return [content];

  let regex: RegExp;
  try {
    regex = new RegExp(`(${pattern})`, "gi");
  } catch {
    return [content];
  }

  const parts = content.split(regex);
  if (parts.length <= 1) return [content];

  // Odd-indexed parts are the captured group matches from split-with-capture
  return parts.map((part, i) =>
    i % 2 === 1 ? (
      <span key={i} className={classes.highlight}>
        {part}
      </span>
    ) : (
      part
    ),
  );
}

interface SearchResultProps {
  text: string;
  isError: boolean;
  args: Record<string, unknown>;
}

export function SearchResult({ text, isError, args }: SearchResultProps) {
  const pattern = (args.pattern ?? args.query ?? args.search ?? "") as string;

  const parsed = useMemo(() => {
    if (isError) return null;
    try {
      return parseRipgrepOutput(text);
    } catch {
      return null;
    }
  }, [text, isError]);

  if (isError) {
    return (
      <Text size="xs" c="red" style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
        {text}
      </Text>
    );
  }

  // Files-only mode: just paths, one per line
  if (!parsed && isFilesOnlyOutput(text)) {
    const paths = text.split("\n").filter((l) => l.trim() !== "");
    return (
      <Box className={classes.list}>
        {paths.map((p) => (
          <Box key={p} mb={2}>
            <PathChip path={p} full copyable />
          </Box>
        ))}
      </Box>
    );
  }

  // Ripgrep structured output
  if (parsed) {
    return (
      <Box className={classes.list}>
        {parsed.map((group) => (
          <div key={group.filePath} className={classes.group}>
            <PathChip path={group.filePath} full copyable />
            {group.matches.map((m, mi) => (
              <div key={`${m.lineNum}-${mi}`} className={classes.matchRow}>
                <span className={classes.lineNum}>{m.lineNum}</span>
                <span className={classes.matchContent}>
                  {highlightPattern(m.content, pattern)}
                </span>
              </div>
            ))}
          </div>
        ))}
      </Box>
    );
  }

  // Fallback: raw text
  return (
    <Text
      size="xs"
      style={{
        whiteSpace: "pre-wrap",
        wordBreak: "break-word",
        fontFamily: "var(--mantine-font-family-monospace)",
      }}
    >
      {text}
    </Text>
  );
}
