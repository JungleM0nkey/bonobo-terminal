import { IconChevronRight } from "@tabler/icons-react";
import type { EnrichedTool } from "./ToolRow.js";
import { ToolRow } from "./ToolRow.js";
import classes from "./ToolCategoryCard.module.css";

interface ToolCategoryCardProps {
  label: string;
  tools: EnrichedTool[];
  activeTriggers: string[];
  isExpanded: boolean;
  onToggleExpand: () => void;
  onToolClick: (tool: EnrichedTool) => void;
  onToolToggleEnable: (tool: EnrichedTool, nextEnabled: boolean) => void;
  pendingToggleNames: Set<string>;
  toggleErrors?: Map<string, string>;
}

export function ToolCategoryCard({
  label,
  tools,
  activeTriggers,
  isExpanded,
  onToggleExpand,
  onToolClick,
  onToolToggleEnable,
  pendingToggleNames,
  toggleErrors,
}: ToolCategoryCardProps) {
  return (
    <div className={classes.card}>
      <div className={classes.header} onClick={onToggleExpand}>
        <IconChevronRight
          size={14}
          className={classes.chevron}
          data-open={isExpanded || undefined}
        />
        <span className={classes.label}>{label}</span>
        <span className={classes.count}>{tools.length} tools</span>
      </div>

      {isExpanded && (
        <div className={classes.list}>
          {tools.map((tool) => (
            <div key={tool.name} className={classes.row}>
              <ToolRow
                tool={tool}
                activeTriggers={activeTriggers}
                onClick={onToolClick}
                onToggleEnable={onToolToggleEnable}
                isPending={pendingToggleNames.has(tool.name)}
                toggleErrors={toggleErrors}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
