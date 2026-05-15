import {
  IconArrowsExchange,
  IconRefresh,
  IconTrash,
} from "@tabler/icons-react";
import {
  ConfigSection,
  configSectionClasses,
} from "../shared/ConfigSection.js";
import { TreeServiceRow } from "../shared/TreeServiceRow.js";
import { useFilteredSection } from "../shared/useFilteredSection.js";
import { apiFetch } from "../../../services/api.js";
import type { Mcp2cliSource } from "../../../types/api.js";
import classes from "./ExternalSections.module.css";

type AccessLevels = Record<string, "read-only" | "read-write">;

interface ExternalCliMcpSectionProps {
  sources: Mcp2cliSource[];
  accessLevels: AccessLevels;
  filterQuery: string;
  onRefresh: () => void;
  onChanged: () => void;
}

export function ExternalCliMcpSection({
  sources,
  accessLevels,
  filterQuery,
  onRefresh,
  onChanged,
}: ExternalCliMcpSectionProps) {
  const { filtered, collapsed, toggle } = useFilteredSection(
    sources,
    filterQuery,
    (s, q) => s.name.toLowerCase().includes(q) || s.url.toLowerCase().includes(q),
  );

  const remove = async (name: string) => {
    try {
      await apiFetch(`/api/system/cli-tools/sources/${encodeURIComponent(name)}`, {
        method: "DELETE",
      });
      onChanged();
    } catch {/* swallowed */}
  };

  return (
    <ConfigSection
      icon={<IconArrowsExchange size={12} />}
      title="CLI-MCP Bridges"
      subtitle={`${filtered.length} bridge${filtered.length === 1 ? "" : "s"}`}
      status={filtered.length > 0 ? "connected" : "unknown"}
      collapsed={collapsed}
      onToggleCollapse={toggle}
      headerActions={
        <button
          type="button"
          className={classes.iconBtn}
          onClick={onRefresh}
          aria-label="Refresh CLI bridges"
          title="Refresh"
        >
          <IconRefresh size={12} />
        </button>
      }
    >
      {filtered.length === 0 ? (
        <div className={classes.empty}>
          {filterQuery
            ? `No CLI-MCP bridges match "${filterQuery}"`
            : "No CLI-MCP bridges configured"}
        </div>
      ) : (
        <div className={`${configSectionClasses.serviceList} ${configSectionClasses.serviceListFlush}`}>
          {filtered.map((source) => {
            const access = accessLevels[source.name];
            return (
              <div key={source.name} className={configSectionClasses.treeRow}>
                <TreeServiceRow
                  icon={<IconArrowsExchange size={12} />}
                  label={source.name}
                  variant="divider"
                  leadingChips={
                    access
                      ? [
                          {
                            key: "access",
                            text: access,
                            tone: (access === "read-only" ? "green" : "cyan") as "green" | "cyan",
                          },
                        ]
                      : []
                  }
                  subtext={source.transport}
                  trailingActions={
                    <button
                      type="button"
                      className={`${classes.iconBtn} ${classes.iconBtnDanger}`}
                      onClick={() => remove(source.name)}
                      title="Remove"
                      aria-label={`Remove ${source.name}`}
                    >
                      <IconTrash size={12} />
                    </button>
                  }
                >
                  <dl className={classes.detailGrid}>
                    <dt>URL</dt>
                    <dd>{source.url}</dd>
                    <dt>Transport</dt>
                    <dd>{source.transport}</dd>
                    {source.authHeader && (
                      <>
                        <dt>Auth</dt>
                        <dd>{source.authHeader}</dd>
                      </>
                    )}
                  </dl>
                </TreeServiceRow>
              </div>
            );
          })}
        </div>
      )}
    </ConfigSection>
  );
}
