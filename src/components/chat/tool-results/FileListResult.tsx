import { Box, Text } from "@mantine/core";
import { IconFolder } from "@tabler/icons-react";
import { getFileExtension, getFileTypeColor, getFileIcon } from "../shared/fileTypeUtils";
import { CopyIconButton } from "../shared/CopyIconButton";
import classes from "./FileListResult.module.css";

interface FileListResultProps {
  text: string;
  isError: boolean;
}

interface FileEntry {
  path: string;
  name: string;
  parentDir: string;
  isDirectory: boolean;
}

const TRUNCATION_RE = /^\.\.\.\s*\((\d+)\s+more\s+results?\s+truncated\)$/;

function parseFileList(text: string): { entries: FileEntry[]; truncationNote: string | null } | null {
  try {
    const lines = text.split("\n").filter((l) => l.trim() !== "");
    if (lines.length < 1) return null;

    let truncationNote: string | null = null;
    const entryLines: string[] = [];

    for (const line of lines) {
      const match = TRUNCATION_RE.exec(line.trim());
      if (match) {
        truncationNote = line.trim();
      } else {
        entryLines.push(line.trim());
      }
    }

    if (entryLines.length < 1) return null;

    const entries: FileEntry[] = entryLines.map((path) => {
      const isDirectory = path.endsWith("/");
      const cleanPath = isDirectory ? path.slice(0, -1) : path;
      const parts = cleanPath.split("/");
      const name = parts[parts.length - 1] ?? cleanPath;
      const parentDir = parts.length > 1 ? parts.slice(0, -1).join("/") : "";
      return { path, name, parentDir, isDirectory };
    });

    return { entries, truncationNote };
  } catch {
    return null;
  }
}

/** Group entries by parent directory when there are many files from different dirs. */
function groupByDirectory(entries: FileEntry[]): Map<string, FileEntry[]> {
  const groups = new Map<string, FileEntry[]>();
  for (const entry of entries) {
    const dir = entry.parentDir;
    const list = groups.get(dir) ?? [];
    list.push(entry);
    groups.set(dir, list);
  }
  return groups;
}

function FileRow({ entry, showFullPath }: { entry: FileEntry; showFullPath: boolean }) {
  const ext = getFileExtension(entry.name);
  const colorName = entry.isDirectory ? "teal" : getFileTypeColor(ext);
  const FileIcon = entry.isDirectory ? IconFolder : getFileIcon(entry.name, false);

  return (
    <Box className={classes.row}>
      <FileIcon size={14} color={`var(--mantine-color-${colorName}-5)`} style={{ flexShrink: 0 }} />
      <Text className={classes.fileName} c={colorName} title={entry.path}>
        {showFullPath ? entry.path : entry.name}
      </Text>
      <Box className={classes.copyBtn}>
        <CopyIconButton value={entry.path} size={14} />
      </Box>
    </Box>
  );
}

export function FileListResult({ text, isError }: FileListResultProps) {
  const parsed = parseFileList(text);

  if (!parsed) {
    return (
      <Box className={`${classes.fallback} ${isError ? classes.errorTint : ""}`}>
        {text}
      </Box>
    );
  }

  const { entries, truncationNote } = parsed;

  // Group by directory when there are multiple directories
  const groups = groupByDirectory(entries);
  const useGroups = groups.size > 1;

  return (
    <Box>
      <Box className={classes.list}>
        {useGroups ? (
          Array.from(groups.entries()).map(([dir, files]) => (
            <Box key={dir} className={classes.group}>
              {dir && (
                <Box className={classes.dirHeader}>
                  <IconFolder size={13} color="var(--mantine-color-teal-5)" />
                  <Text size="xs" c="dimmed" fw={500}>
                    {dir}/
                  </Text>
                </Box>
              )}
              {files.map((entry) => (
                <FileRow key={entry.path} entry={entry} showFullPath={!dir} />
              ))}
            </Box>
          ))
        ) : (
          entries.map((entry) => (
            <FileRow key={entry.path} entry={entry} showFullPath />
          ))
        )}
      </Box>
      {truncationNote && (
        <Text className={classes.truncateNote}>{truncationNote}</Text>
      )}
    </Box>
  );
}
