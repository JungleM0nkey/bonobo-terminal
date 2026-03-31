import { Box, Text } from "@mantine/core";
import { IconFolder } from "@tabler/icons-react";
import { getFileExtension, getFileTypeColor, getFileIcon } from "../shared/fileTypeUtils";
import classes from "./FileTreeResult.module.css";

interface FileNode {
  name: string;
  isDirectory: boolean;
  depth: number;
  prefix: string; // tree connector chars (├── └── etc.)
}

/** Unicode box-drawing and tree characters used by `tree`, `eza --tree`, etc. */
const TREE_CONNECTOR = /^([│├└─┬┐┘┤┴┼ ]*[├└]──\s?)/;
const TREE_CHARS = /[│├└─┬┐┘┤┴┼]/;

/**
 * Detect whether a block of text looks like `tree` command output.
 * Requires at least 3 lines with tree drawing characters.
 */
export function isTreeOutput(text: string): boolean {
  const lines = text.split("\n").filter((l) => l.trim());
  if (lines.length < 3) return false;
  let treeLines = 0;
  for (const line of lines) {
    if (TREE_CHARS.test(line)) treeLines++;
  }
  return treeLines / lines.length > 0.4;
}

/**
 * Detect whether text looks like a flat file/directory listing (ls output).
 * One path per line, most lines look like file/directory names.
 */
export function isFileListOutput(text: string): boolean {
  const lines = text.split("\n").filter((l) => l.trim());
  if (lines.length < 2) return false;
  const pathLike = /^[\w./@-][\w./@\s-]*$/;
  let matches = 0;
  for (const line of lines) {
    if (pathLike.test(line.trim())) matches++;
  }
  return matches / lines.length > 0.7;
}

function parseTreeOutput(text: string): FileNode[] {
  const lines = text.split("\n");
  const nodes: FileNode[] = [];

  for (const line of lines) {
    if (!line.trim()) continue;

    const connectorMatch = line.match(TREE_CONNECTOR);
    let name: string;
    let prefix: string;
    let depth: number;

    if (connectorMatch) {
      prefix = connectorMatch?.[1] ?? "";
      name = line.slice(prefix.length).trim();
      // Depth: count how many "levels" of indentation (│ or spaces groups of ~4)
      const leadPart = prefix.replace(/[├└─]/g, " ");
      depth = Math.max(1, Math.round(leadPart.length / 4));
    } else {
      // Root line or non-tree line
      name = line.trimEnd();
      prefix = "";
      depth = 0;
    }

    // Directories: end with /, or have no extension and no connector (root dir header)
    const isDirectory =
      name.endsWith("/") ||
      (depth === 0 && !name.includes(".")) ||
      name.endsWith("/.");
    if (name.endsWith("/")) name = name.slice(0, -1);

    if (name) {
      nodes.push({ name, isDirectory, depth, prefix });
    }
  }

  return nodes;
}

function parseFlatListing(text: string): FileNode[] {
  return text
    .split("\n")
    .filter((l) => l.trim())
    .map((line) => {
      const name = line.trim();
      const isDirectory = name.endsWith("/") || !name.includes(".");
      return {
        name: name.replace(/\/$/, ""),
        isDirectory,
        depth: 0,
        prefix: "",
      };
    });
}

interface FileTreeResultProps {
  text: string;
  mode: "tree" | "flat";
}

export function FileTreeResult({ text, mode }: FileTreeResultProps) {
  const nodes = mode === "tree" ? parseTreeOutput(text) : parseFlatListing(text);

  if (nodes.length === 0) {
    return (
      <Box className={classes.fallback}>
        {text}
      </Box>
    );
  }

  return (
    <Box className={classes.container}>
      {nodes.map((node, i) => {
        const ext = getFileExtension(node.name);
        const colorName = node.isDirectory ? "teal" : getFileTypeColor(ext);
        const FileIcon = node.isDirectory
          ? IconFolder
          : getFileIcon(node.name, false);

        return (
          <Box key={i} className={classes.row}>
            {node.prefix && (
              <span className={classes.connector}>{node.prefix}</span>
            )}
            {!node.prefix && node.depth === 0 && mode === "tree" && i > 0 && null}
            <FileIcon
              size={14}
              color={`var(--mantine-color-${colorName}-5)`}
              style={{ flexShrink: 0 }}
            />
            <Text
              component="span"
              className={node.isDirectory ? classes.dirName : classes.fileName}
              c={node.isDirectory ? "teal.4" : undefined}
            >
              {node.name}
            </Text>
          </Box>
        );
      })}
    </Box>
  );
}
