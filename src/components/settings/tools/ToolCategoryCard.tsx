import { useState } from "react";
import {
  IconAdjustmentsHorizontal,
  IconActivity,
  IconBrain,
  IconChevronRight,
  IconCode,
  IconFile,
  IconMovie,
  IconPlug,
  IconServer,
  IconTerminal2,
  IconTool,
  IconWorld,
} from "@tabler/icons-react";
import type { ReactNode } from "react";
import type { EnrichedTool } from "./ToolRow.js";
import { ToolRow } from "./ToolRow.js";
import classes from "./ToolCategoryCard.module.css";

interface ToolCategoryCardProps {
  /** Category id (e.g. "shell", "code_search"). Drives the leading icon. */
  categoryId: string;
  label: string;
  tools: EnrichedTool[];
  activeTriggers: string[];
  isExpanded: boolean;
  onToggleExpand: () => void;
  onToolClick: (tool: EnrichedTool) => void;
  onToolToggleEnable: (tool: EnrichedTool, nextEnabled: boolean) => void;
  pendingToggleNames: Set<string>;
  toggleErrors?: Map<string, string>;
  /** Optional per-tool sub-row content keyed by tool.name. When present,
   *  the matching ToolRow gets an expand chevron and the sub-row renders
   *  immediately beneath it in the same list column. */
  subRows?: Record<string, ReactNode>;
}

/** Per-category leading glyph. Kept in sync with TOOL_CATEGORIES in
 *  server/src/config/toolDisplay.ts — update both when adding a bucket. */
const CATEGORY_ICONS: Record<string, React.ComponentType<{ size?: number; className?: string }>> = {
  shell: IconTerminal2,
  file_io: IconFile,
  code_search: IconCode,
  web: IconWorld,
  memory: IconBrain,
  media: IconMovie,
  ssh: IconServer,
  system: IconActivity,
  mcp_agents: IconPlug,
  meta: IconAdjustmentsHorizontal,
};

export function ToolCategoryCard({
  categoryId,
  label,
  tools,
  activeTriggers,
  isExpanded,
  onToggleExpand,
  onToolClick,
  onToolToggleEnable,
  pendingToggleNames,
  toggleErrors,
  subRows,
}: ToolCategoryCardProps) {
  const CategoryIcon = CATEGORY_ICONS[categoryId] ?? IconTool;
  // "Active" in the category subtext mirrors the global "ACTIVE TOOLS"
  // counter in the subheader strip: tools the user has toggled on. Locked
  // (always-on) tools count as active. Deprecated tools are included in the
  // total so the denominator matches the visible card list.
  const enabledCount = tools.filter((t) => t.enabled).length;
  const activeTools = tools.filter((t) => !t.deprecated);
  const deprecatedTools = tools.filter((t) => t.deprecated);

  // Track which tool has its sub-row expanded — only one at a time.
  // Today only `generate_video` is wired with a sub-row, so a single slot
  // is both simpler than a Set and forward-compatible if a future tool
  // adds one: opening the new sub-row will collapse the previously-open one.
  const [expandedSubRow, setExpandedSubRow] = useState<string | null>(null);
  const toggleSubRow = (name: string) =>
    setExpandedSubRow((prev) => (prev === name ? null : name));

  const renderRow = (tool: EnrichedTool, dimmed?: boolean) => {
    const subRow = subRows?.[tool.name];
    const hasSub = subRow != null;
    const subOpen = hasSub && expandedSubRow === tool.name;
    return (
      <div key={tool.name} className={classes.row}>
        <ToolRow
          tool={tool}
          activeTriggers={activeTriggers}
          onClick={onToolClick}
          onToggleEnable={onToolToggleEnable}
          isPending={pendingToggleNames.has(tool.name)}
          toggleErrors={toggleErrors}
          dimmed={dimmed}
          expandable={hasSub}
          expanded={subOpen}
          onToggleExpand={hasSub ? () => toggleSubRow(tool.name) : undefined}
        />
        {hasSub && subOpen && (
          <div className={classes.subRow}>{subRow}</div>
        )}
      </div>
    );
  };

  return (
    <div className={classes.card}>
      <button
        type="button"
        className={classes.header}
        onClick={onToggleExpand}
        aria-expanded={isExpanded}
        data-expanded={isExpanded || undefined}
      >
        <span className={classes.headerLeft}>
          <CategoryIcon size={14} className={classes.categoryIcon} />
          <span className={classes.titleStack}>
            <span className={classes.label}>{label}</span>
            <span className={classes.count}>
              {enabledCount}/{tools.length} {tools.length === 1 ? "tool" : "tools"}
            </span>
          </span>
        </span>
        <IconChevronRight
          size={14}
          className={classes.chevron}
          data-open={isExpanded || undefined}
        />
      </button>

      {isExpanded && (
        <>
          {activeTools.length > 0 && (
            <div className={classes.list}>
              {activeTools.map((tool) => renderRow(tool))}
            </div>
          )}
          {deprecatedTools.length > 0 && (
            <details className={classes.deprecatedSection}>
              <summary className={classes.deprecatedSummary}>
                Deprecated ({deprecatedTools.length})
              </summary>
              <div className={classes.list}>
                {deprecatedTools.map((tool) => renderRow(tool, true))}
              </div>
            </details>
          )}
        </>
      )}
    </div>
  );
}
