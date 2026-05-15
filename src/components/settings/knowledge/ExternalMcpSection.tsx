import { SquareToggle } from "@bonobo/ui";
import {
  IconPlugConnected,
  IconPlugOff,
  IconPlus,
  IconRefresh,
  IconServer,
} from "@tabler/icons-react";
import {
  ConfigSection,
  configSectionClasses,
} from "../shared/ConfigSection.js";
import { TreeServiceRow } from "../shared/TreeServiceRow.js";
import type { PulseStatus } from "../shared/StatusPulse.js";
import { useFilteredSection } from "../shared/useFilteredSection.js";
import { TrustAnnotationsControl } from "./TrustAnnotationsControl.js";
import { apiFetch } from "../../../services/api.js";
import type { McpServerInfo } from "../../../types/api.js";
import classes from "./ExternalSections.module.css";

interface ExternalMcpSectionProps {
  servers: McpServerInfo[];
  filterQuery: string;
  onAdd: () => void;
  onRefreshAll: () => void;
  onChanged: () => void;
  /** Toggle one MCP tool. The orchestrator owns the disabled-list state and
   *  serializes writes — a single PUT per click, no GET-then-PUT race. */
  onToolToggle: (serverName: string, toolName: string, nextEnabled: boolean) => void;
}

function aggregateConnectionStatus(servers: McpServerInfo[]): PulseStatus {
  if (servers.length === 0) return "unknown";
  const connected = servers.filter((s) => s.connected).length;
  if (connected === 0) return "offline";
  if (connected === servers.length) return "connected";
  return "active";
}

export function ExternalMcpSection({
  servers,
  filterQuery,
  onAdd,
  onRefreshAll,
  onChanged,
  onToolToggle,
}: ExternalMcpSectionProps) {
  const { filtered, forceOpen, collapsed, toggle } = useFilteredSection(
    servers,
    filterQuery,
    (s, q) =>
      s.name.toLowerCase().includes(q) ||
      s.tools.some(
        (t) =>
          t.name.toLowerCase().includes(q) ||
          (t.description?.toLowerCase().includes(q) ?? false),
      ),
  );

  const refreshOne = async (name: string) => {
    try {
      await apiFetch(`/api/mcp/servers/${encodeURIComponent(name)}/test`, { method: "POST" });
      onChanged();
    } catch {/* swallowed */}
  };

  const disconnect = async (name: string) => {
    try {
      await apiFetch(`/api/mcp/servers/${encodeURIComponent(name)}`, { method: "DELETE" });
      onChanged();
    } catch {/* swallowed */}
  };

  /** Set the trustAnnotations override for a server.
   *  - `true` / `false` writes an explicit value
   *  - `null` clears the override and reverts to the transport-derived
   *    default (handled server-side by patchServerOverride's null = delete
   *    semantics). */
  const setTrustAnnotations = async (name: string, value: boolean | null) => {
    try {
      await apiFetch(`/api/mcp/config/${encodeURIComponent(name)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ trustAnnotations: value }),
      });
      onChanged();
    } catch {/* swallowed */}
  };

  return (
    <ConfigSection
      icon={<IconServer size={12} />}
      title="MCP Servers"
      subtitle={`${filtered.length} connected`}
      status={aggregateConnectionStatus(filtered)}
      collapsed={collapsed}
      onToggleCollapse={toggle}
      headerActions={
        <>
          <button
            type="button"
            className={classes.iconBtn}
            onClick={onRefreshAll}
            aria-label="Refresh MCP servers"
            title="Refresh"
          >
            <IconRefresh size={12} />
          </button>
          <button
            type="button"
            className={classes.iconBtn}
            onClick={onAdd}
            aria-label="Add MCP server"
            title="Add MCP server"
          >
            <IconPlus size={12} />
          </button>
        </>
      }
    >
      {filtered.length === 0 ? (
        <div className={classes.empty}>
          {filterQuery
            ? `No MCP servers match "${filterQuery}"`
            : "No MCP servers connected"}
        </div>
      ) : (
        <div className={`${configSectionClasses.serviceList} ${configSectionClasses.serviceListFlush}`}>
          {filtered.map((server) => {
            const enabledCount = server.tools.filter((t) => t.enabled).length;
            const status: PulseStatus = server.connected ? "connected" : "offline";
            return (
              <div key={server.name} className={configSectionClasses.treeRow}>
                <TreeServiceRow
                  icon={
                    server.connected ? (
                      <IconPlugConnected size={12} />
                    ) : (
                      <IconPlugOff size={12} />
                    )
                  }
                  statusPulse={status}
                  label={server.name}
                  variant="divider"
                  leadingChips={[
                    {
                      key: "tools",
                      text: `${enabledCount}/${server.tools.length} tools`,
                      tone: enabledCount === server.tools.length ? undefined : "yellow",
                    },
                  ]}
                  subtext={server.transport}
                  trailingActions={
                    <button
                      type="button"
                      className={`${classes.iconBtn} ${classes.iconBtnDanger}`}
                      onClick={() => disconnect(server.name)}
                      title="Disconnect"
                      aria-label={`Disconnect ${server.name}`}
                    >
                      <IconPlugOff size={12} />
                    </button>
                  }
                  defaultExpanded={forceOpen}
                >
                  <div className={classes.serverBody}>
                    <div className={classes.controlRow}>
                      <span className={classes.controlLabel}>
                        Trust annotation tier hints
                        <span className={classes.controlHint}>
                          When trusted, MCP `annotations.readOnlyHint` may lower a
                          tool's risk tier. `Default` follows the transport convention.
                        </span>
                      </span>
                      <TrustAnnotationsControl
                        value={server.trustAnnotations}
                        transport={server.transport}
                        onChange={(next) => setTrustAnnotations(server.name, next)}
                      />
                    </div>

                    {server.tools.length === 0 ? (
                      <div className={classes.emptyToolList}>No tools discovered</div>
                    ) : (
                      <ul className={classes.toolList}>
                        {server.tools.map((tool) => (
                          <li key={tool.name} className={classes.toolRow}>
                            <div className={classes.toolNameCol}>
                              <span className={classes.toolName}>{tool.name}</span>
                              {tool.description && (
                                <span className={classes.toolDesc}>{tool.description}</span>
                              )}
                            </div>
                            <SquareToggle
                              size="sm"
                              checked={tool.enabled}
                              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                                onToolToggle(server.name, tool.name, e.currentTarget.checked)
                              }
                            />
                          </li>
                        ))}
                      </ul>
                    )}

                    <button
                      type="button"
                      className={classes.actionLink}
                      onClick={() => refreshOne(server.name)}
                    >
                      Re-discover tools
                    </button>
                  </div>
                </TreeServiceRow>
              </div>
            );
          })}
        </div>
      )}
    </ConfigSection>
  );
}
