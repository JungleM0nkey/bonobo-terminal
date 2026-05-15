import { useState } from "react";
import {
  ConfigSection,
  configSectionClasses,
} from "../shared/ConfigSection.js";
import type { PulseStatus } from "../shared/StatusPulse.js";
import { BuiltinToolRow } from "./BuiltinToolRow.js";
import { CATEGORY_ICON, DefaultCategoryIcon } from "./categoryIcons.js";
import type { EnrichedTool } from "./types.js";

interface BuiltinCategorySectionProps {
  categoryId: string;
  label: string;
  tools: EnrichedTool[];
  activeTriggers: string[];
  onToolClick: (tool: EnrichedTool) => void;
  onToolToggleEnable: (tool: EnrichedTool, nextEnabled: boolean) => void;
  pendingToggleNames: Set<string>;
  toggleErrors: Map<string, string>;
  /** When non-empty, force the section open (caller is filtering and wants
   *  every match visible). */
  forceOpen?: boolean;
  /** Optional per-tool extras to inject into a tool's expand body. Keyed by
   *  tool name. Currently used only for the `generate_video` row to render
   *  its model selector. */
  extraBodies?: Record<string, React.ReactNode>;
}

/** Section pulse colour reflects how many tools in this category are
 *  enabled. Mirrors the convention SshHostsSection uses for reachability. */
function aggregateEnabledStatus(tools: EnrichedTool[]): PulseStatus {
  if (tools.length === 0) return "unknown";
  const enabled = tools.filter((t) => t.enabled).length;
  if (enabled === 0) return "offline";
  if (enabled === tools.length) return "connected";
  return "active";
}

export function BuiltinCategorySection({
  categoryId,
  label,
  tools,
  activeTriggers,
  onToolClick,
  onToolToggleEnable,
  pendingToggleNames,
  toggleErrors,
  forceOpen = false,
  extraBodies,
}: BuiltinCategorySectionProps) {
  const [userCollapsed, setUserCollapsed] = useState(true);
  const Icon = CATEGORY_ICON[categoryId] ?? DefaultCategoryIcon;
  const enabled = tools.filter((t) => t.enabled).length;
  const subtitle = `${enabled}/${tools.length} enabled`;

  // When the parent is filtering, force the section open so matching rows
  // stay visible. The user's last collapsed state is preserved in
  // `userCollapsed` so collapsing restores once the filter clears.
  const collapsed = forceOpen ? false : userCollapsed;

  return (
    <ConfigSection
      icon={<Icon size={12} />}
      title={label}
      subtitle={subtitle}
      status={aggregateEnabledStatus(tools)}
      collapsed={collapsed}
      onToggleCollapse={() => setUserCollapsed((v) => !v)}
    >
      <div className={`${configSectionClasses.serviceList} ${configSectionClasses.serviceListFlush}`}>
        {tools.map((tool) => (
          <div key={tool.name} className={configSectionClasses.treeRow}>
            <BuiltinToolRow
              tool={tool}
              activeTriggers={activeTriggers}
              onClick={onToolClick}
              onToggleEnable={onToolToggleEnable}
              isPending={pendingToggleNames.has(tool.name)}
              toggleErrors={toggleErrors}
              extraBody={extraBodies?.[tool.name]}
            />
          </div>
        ))}
      </div>
    </ConfigSection>
  );
}
