import { useState, useMemo } from "react";
import { Box, Text, UnstyledButton } from "@mantine/core";
import { PathChip } from "../PathChip";
import { StreamingMarkdown } from "../StreamingMarkdown/StreamingMarkdown";
import { getFileExtension } from "../../utils/fileTypeUtils";
import classes from "./FileContentResult.module.css";

const COLLAPSE_THRESHOLD = 100;
const VISIBLE_LINES = 60;

const extToLang: Record<string, string> = {
  ts: "typescript",
  tsx: "typescript",
  js: "javascript",
  jsx: "javascript",
  py: "python",
  json: "json",
  css: "css",
  html: "html",
  sh: "bash",
  bash: "bash",
  rs: "rust",
  go: "go",
  md: "markdown",
  yaml: "yaml",
  yml: "yaml",
  toml: "toml",
  sql: "sql",
};

function mapExtToLanguage(ext: string): string {
  return extToLang[ext.toLowerCase()] ?? "text";
}

interface FileContentResultProps {
  text: string;
  isError: boolean;
  args: Record<string, unknown>;
}

export function FileContentResult({ text, isError, args }: FileContentResultProps) {
  const [expanded, setExpanded] = useState(false);

  const filePath = (args.path ?? args.file ?? "") as string;
  const ext = getFileExtension(filePath);
  const lang = mapExtToLanguage(ext);

  const lines = useMemo(() => text.split("\n"), [text]);
  const totalLines = lines.length;
  const isLong = totalLines > COLLAPSE_THRESHOLD;

  const displayContent = useMemo(() => {
    if (!isLong || expanded) return text;
    return lines.slice(0, VISIBLE_LINES).join("\n");
  }, [text, lines, isLong, expanded]);

  if (isError) {
    return (
      <Box>
        {filePath && (
          <div className={classes.header}>
            <PathChip path={filePath} copyable />
          </div>
        )}
        <Text size="xs" c="red" style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
          {text}
        </Text>
      </Box>
    );
  }

  const backtickRuns = [...displayContent.matchAll(/`+/g)].map((m) => m[0].length);
  const fenceLen = Math.max(3, ...backtickRuns) + 1;
  const fence = "`".repeat(fenceLen);
  const fenced = `${fence}${lang}\n${displayContent}\n${fence}`;

  return (
    <Box>
      {filePath && (
        <div className={classes.header}>
          <PathChip path={filePath} copyable />
        </div>
      )}
      <div className={classes.content}>
        <StreamingMarkdown content={fenced} isStreaming={false} />
      </div>
      {isLong && !expanded && (
        <UnstyledButton
          className={classes.expandBtn}
          onClick={() => setExpanded(true)}
        >
          Show full file ({totalLines} lines)
        </UnstyledButton>
      )}
    </Box>
  );
}
