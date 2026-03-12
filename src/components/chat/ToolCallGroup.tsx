import { useState } from "react";
import { UnstyledButton, Collapse, Text, Group, Box } from "@mantine/core";
import { IconChevronRight, IconCheck, IconWorldSearch } from "@tabler/icons-react";
import type { InlineToolCall } from "../../types/chat";
import { ToolCallInline } from "./ToolCallInline";
import classes from "./ToolCallGroup.module.css";

/** Human-readable summary for a group of same-name tool calls. */
function groupLabel(name: string, count: number): string {
  switch (name) {
    case "web_scrape":
      return `Scraped ${count} pages`;
    case "web_crawl":
      return `Crawled ${count} sites`;
    case "web_search":
      return `Searched ${count} pages`;
    case "read_file":
      return `Read ${count} files`;
    case "search_code":
    case "search_files":
      return `${count} searches`;
    default:
      return `${name} (${count})`;
  }
}

interface ToolCallGroupProps {
  calls: InlineToolCall[];
}

export function ToolCallGroup({ calls }: ToolCallGroupProps) {
  const [opened, setOpened] = useState(false);
  const name = calls[0].name;

  return (
    <Box className={classes.root}>
      <UnstyledButton
        onClick={() => setOpened((o) => !o)}
        className={classes.toggle}
      >
        <Group gap={6}>
          <IconCheck size={14} color="var(--mantine-color-teal-5)" />
          <IconWorldSearch size={14} />
          <Text size="xs" fw={500} style={{ flex: 1 }}>
            {groupLabel(name, calls.length)}
          </Text>
          <IconChevronRight
            size={12}
            className={classes.chevron}
            data-opened={opened || undefined}
          />
        </Group>
      </UnstyledButton>
      <Collapse in={opened}>
        <Box className={classes.detail}>
          {calls.map((tc) => (
            <ToolCallInline key={tc.id} toolCall={tc} />
          ))}
        </Box>
      </Collapse>
    </Box>
  );
}
