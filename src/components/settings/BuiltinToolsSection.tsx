import { useState, useEffect, useCallback } from "react";
import { IconChevronRight } from "@tabler/icons-react";
import { fetchJson } from "../../services/api";
import classes from "./BuiltinToolsSection.module.css";

interface ToolGroup {
  label: string;
  tools: string[];
}

interface ConditionalGroup extends ToolGroup {
  condition: string;
}

interface ToolGroupsResponse {
  alwaysOn: ToolGroup;
  triggered: ToolGroup[];
  conditional: ConditionalGroup[];
  meta: ToolGroup;
}

interface BuiltinToolsSectionProps {
  activeTriggers?: string[];
}

export function BuiltinToolsSection({ activeTriggers = [] }: BuiltinToolsSectionProps) {
  const [data, setData] = useState<ToolGroupsResponse | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const fetchGroups = useCallback(async () => {
    try {
      const data = await fetchJson<ToolGroupsResponse>("/api/system/tool-groups");
      if (data) setData(data);
    } catch (e) {
      console.debug("[BuiltinToolsSection] failed to fetch:", e);
    }
  }, []);

  useEffect(() => {
    fetchGroups();
  }, [fetchGroups]);

  const toggleExpanded = (key: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  if (!data) return null;

  const activeSet = new Set(activeTriggers);

  // Deduplicate triggered groups (same label appears once)
  const seenLabels = new Set<string>();
  const deduped = data.triggered.filter((g) => {
    if (seenLabels.has(g.label)) return false;
    seenLabels.add(g.label);
    return true;
  });

  return (
    <div className={classes.groupList}>
      {/* Always-on core tools */}
      <GroupCard
        label={data.alwaysOn.label}
        tools={data.alwaysOn.tools}
        badge={<span className={classes.badgeAlways}>always</span>}
        expanded={expanded.has("core")}
        onToggle={() => toggleExpanded("core")}
      />

      {/* Keyword-triggered groups */}
      {deduped.map((group) => (
        <GroupCard
          key={group.label}
          label={group.label}
          tools={group.tools}
          badge={
            activeSet.has(group.label) ? (
              <span className={classes.badgeActive}>active</span>
            ) : undefined
          }
          expanded={expanded.has(group.label)}
          onToggle={() => toggleExpanded(group.label)}
        />
      ))}

      {/* Conditional groups (sub-agent) */}
      {data.conditional.map((group) => (
        <GroupCard
          key={group.label}
          label={group.label}
          tools={group.tools}
          badge={<span className={classes.badgeConditional} title={group.condition}>cond.</span>}
          expanded={expanded.has(group.label)}
          onToggle={() => toggleExpanded(group.label)}
        />
      ))}

      {/* Meta-tools (remote only) */}
      <GroupCard
        label={data.meta.label}
        tools={data.meta.tools}
        badge={<span className={classes.badgeRemote}>remote</span>}
        expanded={expanded.has("meta")}
        onToggle={() => toggleExpanded("meta")}
      />
    </div>
  );
}

function GroupCard({
  label,
  tools,
  badge,
  expanded,
  onToggle,
}: {
  label: string;
  tools: string[];
  badge?: React.ReactNode;
  expanded: boolean;
  onToggle: () => void;
}) {
  return (
    <div className={classes.groupCard}>
      <div className={classes.groupHeader} onClick={onToggle}>
        <span className={classes.groupChevron} data-open={expanded || undefined}>
          <IconChevronRight size={10} />
        </span>
        <span className={classes.groupName}>{label}</span>
        {badge}
        <span className={classes.groupToolCount}>
          {tools.length} tool{tools.length !== 1 ? "s" : ""}
        </span>
      </div>
      {expanded && (
        <div className={classes.toolList}>
          {tools.map((name) => (
            <div key={name} className={classes.toolRow}>
              <span className={classes.toolName}>{name}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
