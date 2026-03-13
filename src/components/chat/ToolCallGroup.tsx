import { useState } from "react";
import { IconCheck, IconWorldSearch } from "@tabler/icons-react";
import { CollapsibleSection } from "./shared/CollapsibleSection";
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
    <CollapsibleSection
      opened={opened}
      onToggle={() => setOpened((o) => !o)}
      icon={
        <>
          <IconCheck size={14} color="var(--mantine-color-teal-5)" />
          <IconWorldSearch size={14} />
        </>
      }
      label={groupLabel(name, calls.length)}
      className={classes.root}
      contentClassName={classes.detail}
    >
      {calls.map((tc) => (
        <ToolCallInline key={tc.id} toolCall={tc} />
      ))}
    </CollapsibleSection>
  );
}
