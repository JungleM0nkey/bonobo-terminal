import { useState } from "react";
import { useAgents } from "../../../hooks/agents/useAgents.js";
import { SettingsSkeleton } from "../shared/SettingsSkeleton.js";
import { AgentHostSection } from "./sections/AgentHostSection.js";
import classes from "./AgentsPanel.module.css";

/**
 * Agents tab — Settings drawer → Agents rail item. Groups the six static
 * sub-agents (vision, research, summarizers, embeddings) by host into two
 * collapsible tree sections (Local Ollama + melmbox), each showing a
 * status pulse + per-row meta chips. Click-to-expand reveals the model
 * `<Select>`, the env var name, and a "takes effect on restart" note.
 *
 * Persistence is per-agent: changing the row's model fires PUT
 * /api/agents/:id; the trailing reset button on customised rows fires
 * DELETE /api/agents/:id.
 */
export function AgentsPanel() {
  const { groups, loading, refreshing, saving, refresh, setModel, resetModel } =
    useAgents();
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  if (loading) {
    return <SettingsSkeleton label="Loading agents" />;
  }

  if (groups.length === 0) {
    return (
      <div className={classes.errorBanner} role="alert">
        No agents configured.
      </div>
    );
  }

  return (
    <div className={classes.root}>
      {groups.map((group) => (
        <AgentHostSection
          key={group.host}
          group={group}
          collapsed={collapsed[group.host] ?? false}
          onToggleCollapse={() =>
            setCollapsed((prev) => ({
              ...prev,
              [group.host]: !(prev[group.host] ?? false),
            }))
          }
          refreshing={refreshing[group.host] ?? false}
          onRefresh={() => { void refresh(group.host); }}
          saving={saving}
          onSetModel={setModel}
          onReset={resetModel}
        />
      ))}
    </div>
  );
}
