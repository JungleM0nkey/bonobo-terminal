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
  const activeTools = tools.filter((t) => !t.deprecated);
  const deprecatedTools = tools.filter((t) => t.deprecated);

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
        <>
          {activeTools.length > 0 && (
            <div className={classes.list}>
              {activeTools.map((tool) => (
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
          {deprecatedTools.length > 0 && (
            <details className={classes.deprecatedSection}>
              <summary className={classes.deprecatedSummary}>
                Deprecated ({deprecatedTools.length})
              </summary>
              {deprecatedTools.map((tool) => (
                <div key={tool.name} className={classes.row}>
                  <ToolRow
                    tool={tool}
                    activeTriggers={activeTriggers}
                    onClick={onToolClick}
                    onToggleEnable={onToolToggleEnable}
                    isPending={pendingToggleNames.has(tool.name)}
                    toggleErrors={toggleErrors}
                    dimmed
                  />
                </div>
              ))}
            </details>
          )}
        </>
      )}
    </div>
  );
}
