import { useMemo, useState } from "react";
import { Box, Text, Badge, Tooltip, TextInput } from "@mantine/core";
import { IconSearch } from "@tabler/icons-react";
import classes from "./ToolListResult.module.css";

interface BuiltInTool {
  name: string;
  description: string;
  group: string;
}

interface McpTool {
  name: string;
  description: string;
  server: string;
}

interface ToolListData {
  total: number;
  builtIn: BuiltInTool[];
  mcp: McpTool[];
}

const GROUP_COLORS: Record<string, string> = {
  Core: "blue",
  "Code Search": "cyan",
  Memory: "violet",
  Web: "teal",
  Browser: "orange",
  SSH: "green",
};

/**
 * Try to extract structured tool list JSON from the discover_tools result.
 * Returns null if the result is plain text (old format).
 */
export function parseToolListData(text: string): ToolListData | null {
  const marker = "<!--TOOL_LIST_JSON:";
  if (!text.startsWith(marker)) return null;

  const endIdx = text.indexOf("-->");
  if (endIdx === -1) return null;

  try {
    const json = text.slice(marker.length, endIdx);
    return JSON.parse(json) as ToolListData;
  } catch {
    return null;
  }
}

interface ToolListResultProps {
  text: string;
  isError: boolean;
}

export function ToolListResult({ text, isError }: ToolListResultProps) {
  const data = useMemo(() => parseToolListData(text), [text]);
  const [filter, setFilter] = useState("");

  if (!data || isError) {
    return (
      <Text size="xs" c={isError ? "red" : undefined} style={{ whiteSpace: "pre-wrap" }}>
        {text}
      </Text>
    );
  }

  const q = filter.toLowerCase();
  const filteredBuiltIn = q
    ? data.builtIn.filter(
        (t) => t.name.toLowerCase().includes(q) || t.description.toLowerCase().includes(q) || t.group.toLowerCase().includes(q)
      )
    : data.builtIn;
  const filteredMcp = q
    ? data.mcp.filter(
        (t) => t.name.toLowerCase().includes(q) || t.description.toLowerCase().includes(q) || t.server.toLowerCase().includes(q)
      )
    : data.mcp;

  const totalShown = filteredBuiltIn.length + filteredMcp.length;

  return (
    <Box className={classes.root}>
      <div className={classes.header}>
        <Text size="xs" fw={600}>
          {data.total} tools available
        </Text>
        <TextInput
          size="xs"
          placeholder="Filter tools..."
          leftSection={<IconSearch size={12} />}
          value={filter}
          onChange={(e) => setFilter(e.currentTarget.value)}
          className={classes.filterInput}
        />
      </div>

      <div className={classes.tableWrapper}>
        <table className={classes.table}>
          <thead>
            <tr>
              <th className={classes.thName}>Tool</th>
              <th className={classes.thGroup}>Group</th>
              <th className={classes.thDesc}>Description</th>
            </tr>
          </thead>
          <tbody>
            {filteredBuiltIn.map((t) => (
              <tr key={t.name} className={classes.row}>
                <td className={classes.tdName}>
                  <code className={classes.toolName}>{t.name}</code>
                </td>
                <td className={classes.tdGroup}>
                  <Badge size="xs" variant="light" color={GROUP_COLORS[t.group] ?? "gray"}>
                    {t.group}
                  </Badge>
                </td>
                <td className={classes.tdDesc}>
                  <Tooltip label={t.description} multiline maw={300} withArrow position="top-start">
                    <Text size="xs" c="dimmed" truncate="end" className={classes.descText}>
                      {t.description}
                    </Text>
                  </Tooltip>
                </td>
              </tr>
            ))}
            {filteredMcp.map((t) => (
              <tr key={t.name} className={classes.row}>
                <td className={classes.tdName}>
                  <code className={classes.toolName}>{t.name}</code>
                </td>
                <td className={classes.tdGroup}>
                  <Tooltip label={`Server: ${t.server}`} withArrow>
                    <Badge size="xs" variant="light" color="grape">
                      MCP
                    </Badge>
                  </Tooltip>
                </td>
                <td className={classes.tdDesc}>
                  <Tooltip label={t.description} multiline maw={300} withArrow position="top-start">
                    <Text size="xs" c="dimmed" truncate="end" className={classes.descText}>
                      {t.description}
                    </Text>
                  </Tooltip>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {q && totalShown < data.total && (
        <Text size="xs" c="dimmed" mt={4}>
          Showing {totalShown} of {data.total} tools
        </Text>
      )}
    </Box>
  );
}
