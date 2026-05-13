import { Loader, Select } from "@bonobo/ui";
import { IconRefresh, IconServer } from "@tabler/icons-react";
import {
  ConfigSection,
  configSectionClasses,
} from "../../shared/ConfigSection.js";
import { TreeServiceRow } from "../../shared/TreeServiceRow.js";
import type { PulseStatus } from "../../shared/StatusPulse.js";
import { ModelAvatar } from "../../../shared/ModelAvatar.js";
import type {
  AgentHostGroup,
  AgentInfo,
  OllamaModel,
} from "../../../../hooks/agents/useAgents.js";
import classes from "./AgentHostSection.module.css";

interface AgentHostSectionProps {
  group: AgentHostGroup;
  collapsed: boolean;
  onToggleCollapse: () => void;
  refreshing: boolean;
  onRefresh: () => void;
  /** Per-agent save flag from the hook — drives the row Select's right
   *  spinner and disables interaction while a PUT/DELETE is in flight. */
  saving: Record<string, boolean>;
  onSetModel: (agentId: string, model: string) => void;
  onReset: (agentId: string) => void;
}

function aggregateStatus(agents: AgentInfo[]): PulseStatus {
  if (agents.length === 0) return "unknown";
  const online = agents.filter((a) => a.status === "online").length;
  if (online === agents.length) return "connected";
  if (online === 0) return "offline";
  // Mixed: some agents reachable, some not.
  return "active";
}

function formatSize(bytes: number): string {
  if (bytes <= 0) return "";
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  return `${(bytes / 1e6).toFixed(0)} MB`;
}

export function AgentHostSection({
  group,
  collapsed,
  onToggleCollapse,
  refreshing,
  onRefresh,
  saving,
  onSetModel,
  onReset,
}: AgentHostSectionProps) {
  const status = aggregateStatus(group.agents);
  // Use the backend-provided hostLabel for the subtitle rather than parsing
  // group.host ourselves — keeps the chip robust against non-default ports.
  const subtitle = `${group.host.replace(/^https?:\/\//, "")} · ${group.models.length} models`;

  return (
    <ConfigSection
      icon={<IconServer size={12} />}
      title={group.hostLabel}
      subtitle={subtitle}
      status={status}
      collapsed={collapsed}
      onToggleCollapse={onToggleCollapse}
      headerActions={
        <button
          type="button"
          className={classes.iconBtn}
          onClick={onRefresh}
          aria-label={`Re-probe agents on ${group.hostLabel}`}
          title={`Re-probe agents on ${group.hostLabel}`}
        >
          <IconRefresh
            size={12}
            className={refreshing ? classes.spin : undefined}
          />
        </button>
      }
    >
      <div className={configSectionClasses.serviceList}>
        {group.agents.map((agent) => (
          <div key={agent.id} className={configSectionClasses.treeRow}>
            <AgentRow
              agent={agent}
              models={group.models}
              saving={saving[agent.id] ?? false}
              onSetModel={(model) => onSetModel(agent.id, model)}
              onReset={() => onReset(agent.id)}
            />
          </div>
        ))}
      </div>
    </ConfigSection>
  );
}

/* -- Per-agent row ---------------------------------------------- */

interface AgentRowProps {
  agent: AgentInfo;
  models: OllamaModel[];
  saving: boolean;
  onSetModel: (model: string) => void;
  onReset: () => void;
}

function AgentRow({ agent, models, saving, onSetModel, onReset }: AgentRowProps) {
  // Union the live catalog with the current + default model so the active
  // value is always selectable even if Ollama is unreachable.
  const sizeMap = new Map(models.map((m) => [m.name, m.size]));
  const allNames = [
    ...new Set([...models.map((m) => m.name), agent.model, agent.defaultModel]),
  ].sort();
  const selectData = allNames.map((name) => ({ value: name, label: name }));

  const chips: Array<{
    key: string;
    text: string;
    title?: string;
    tone?: "green" | "red" | "yellow" | "dimmed";
  }> = [
    {
      key: "model",
      text: agent.model,
      title: `Current model${agent.changed ? " (overridden)" : ""}`,
    },
  ];
  if (agent.changed) {
    chips.push({
      key: "changed",
      text: "custom",
      tone: "yellow",
      title: `Differs from default (${agent.defaultModel})`,
    });
  }

  return (
    <TreeServiceRow
      icon={<ModelAvatar presetLabel={agent.model || agent.name} size={12} />}
      statusPulse={agent.status === "online" ? "connected" : "offline"}
      label={agent.name}
      metaChips={chips}
      trailingActions={
        agent.changed ? (
          <button
            type="button"
            className={`${classes.rowAction} ${classes.rowActionReset}`}
            onClick={onReset}
            disabled={saving}
            title={`Reset to default (${agent.defaultModel})`}
            aria-label={`Reset ${agent.name} to default`}
          >
            <IconRefresh size={12} />
          </button>
        ) : undefined
      }
    >
      <div className={classes.body}>
        <div className={classes.description}>{agent.description}</div>
        <Select
          size="xs"
          radius={0}
          data={selectData}
          value={agent.model}
          onChange={(v) => v && onSetModel(v)}
          disabled={saving}
          searchable
          allowDeselect={false}
          className={classes.modelSelect}
          renderOption={({ option }) => {
            const sz = sizeMap.get(option.value);
            return (
              <div className={classes.selectOption}>
                <span>{option.value}</span>
                {sz ? (
                  <span className={classes.selectOptionSize}>
                    {formatSize(sz)}
                  </span>
                ) : null}
              </div>
            );
          }}
          rightSection={saving ? <Loader size={10} /> : undefined}
        />
        <div className={classes.envHint}>
          <code>{agent.envVar}</code>
        </div>
      </div>
    </TreeServiceRow>
  );
}
