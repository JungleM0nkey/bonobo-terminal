import { Box, Badge, Text } from "@mantine/core";
import { PathChip } from "../shared/PathChip";
import classes from "./SymbolListResult.module.css";

interface SymbolEntry {
  path: string;
  line: number;
  kind: string;
  name: string;
  signature: string;
}

interface FileGroup {
  path: string;
  symbols: SymbolEntry[];
}

// Format: path:line kind name(signature)
const SYMBOL_RE = /^(.+?):(\d+)\s+(\w)\s+(.+)$/;

const KIND_LABELS: Record<string, { label: string; color: string }> = {
  f: { label: "fn", color: "blue" },
  c: { label: "class", color: "violet" },
  m: { label: "method", color: "cyan" },
  t: { label: "type", color: "teal" },
  v: { label: "var", color: "yellow" },
  i: { label: "iface", color: "grape" },
  e: { label: "enum", color: "orange" },
  p: { label: "prop", color: "gray" },
  s: { label: "struct", color: "pink" },
};

function parseSymbolOutput(text: string): FileGroup[] | null {
  const lines = text.split("\n").filter((l) => l.trim());
  if (lines.length === 0) return null;

  const entries: SymbolEntry[] = [];
  for (const line of lines) {
    const match = line.match(SYMBOL_RE);
    if (!match) continue;
    const [, path = "", lineStr = "0", kind = "", rest = ""] = match;
    entries.push({
      path,
      line: parseInt(lineStr, 10),
      kind,
      name: rest,
      signature: "",
    });
  }

  if (entries.length === 0) return null;

  // Group by file
  const groupMap = new Map<string, SymbolEntry[]>();
  for (const e of entries) {
    const list = groupMap.get(e.path) ?? [];
    list.push(e);
    groupMap.set(e.path, list);
  }

  return Array.from(groupMap.entries()).map(([path, symbols]) => ({
    path,
    symbols,
  }));
}

interface SymbolListResultProps {
  text: string;
  isError: boolean;
}

export function SymbolListResult({ text, isError }: SymbolListResultProps) {
  const parsed = parseSymbolOutput(text);

  if (!parsed || isError) {
    return (
      <Text
        size="xs"
        c={isError ? "red" : undefined}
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

  return (
    <Box className={classes.list}>
      {parsed.map((group, gi) => (
        <Box key={gi} className={classes.group}>
          <PathChip path={group.path} full copyable />
          {group.symbols.map((sym, si) => {
            const kindInfo = KIND_LABELS[sym.kind] ?? {
              label: sym.kind,
              color: "gray",
            };
            return (
              <Box key={si} className={classes.symbolRow}>
                <Text className={classes.lineNum}>{sym.line}</Text>
                <Badge
                  size="xs"
                  variant="light"
                  color={kindInfo.color}
                  className={classes.kindBadge}
                >
                  {kindInfo.label}
                </Badge>
                <Text className={classes.symbolName}>{sym.name}</Text>
              </Box>
            );
          })}
        </Box>
      ))}
    </Box>
  );
}
