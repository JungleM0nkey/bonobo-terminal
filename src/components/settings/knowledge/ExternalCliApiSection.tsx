import {
  IconCloud,
  IconPlus,
  IconRefresh,
} from "@tabler/icons-react";
import {
  ConfigSection,
  configSectionClasses,
} from "../shared/ConfigSection.js";
import { TreeServiceRow } from "../shared/TreeServiceRow.js";
import { useFilteredSection } from "../shared/useFilteredSection.js";
import type { OcliProfile } from "../../../types/api.js";
import classes from "./ExternalSections.module.css";

type AccessLevels = Record<string, "read-only" | "read-write">;

interface ExternalCliApiSectionProps {
  profiles: OcliProfile[];
  accessLevels: AccessLevels;
  filterQuery: string;
  onAdd: () => void;
  onRefresh: () => void;
}

export function ExternalCliApiSection({
  profiles,
  accessLevels,
  filterQuery,
  onAdd,
  onRefresh,
}: ExternalCliApiSectionProps) {
  const { filtered, collapsed, toggle } = useFilteredSection(
    profiles,
    filterQuery,
    (p, q) =>
      p.name.toLowerCase().includes(q) || p.apiBaseUrl.toLowerCase().includes(q),
  );

  return (
    <ConfigSection
      icon={<IconCloud size={12} />}
      title="CLI API Profiles"
      subtitle={`${filtered.length} profile${filtered.length === 1 ? "" : "s"}`}
      status={filtered.length > 0 ? "connected" : "unknown"}
      collapsed={collapsed}
      onToggleCollapse={toggle}
      headerActions={
        <>
          <button
            type="button"
            className={classes.iconBtn}
            onClick={onRefresh}
            aria-label="Refresh CLI tools"
            title="Refresh"
          >
            <IconRefresh size={12} />
          </button>
          <button
            type="button"
            className={classes.iconBtn}
            onClick={onAdd}
            aria-label="Add CLI source"
            title="Add CLI source"
          >
            <IconPlus size={12} />
          </button>
        </>
      }
    >
      {filtered.length === 0 ? (
        <div className={classes.empty}>
          {filterQuery ? `No CLI profiles match "${filterQuery}"` : "No CLI API profiles configured"}
        </div>
      ) : (
        <div className={`${configSectionClasses.serviceList} ${configSectionClasses.serviceListFlush}`}>
          {filtered.map((profile) => {
            const access = accessLevels[profile.name];
            return (
              <div key={profile.name} className={configSectionClasses.treeRow}>
                <TreeServiceRow
                  icon={<IconCloud size={12} />}
                  label={profile.name}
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
                  metaChips={
                    profile.authType
                      ? [{ key: "auth", text: profile.authType, tone: "dimmed" as const }]
                      : []
                  }
                >
                  <dl className={classes.detailGrid}>
                    <dt>URL</dt>
                    <dd>{profile.apiBaseUrl}</dd>
                    {profile.specUrl && (
                      <>
                        <dt>Spec</dt>
                        <dd>{profile.specUrl}</dd>
                      </>
                    )}
                    {profile.authType && (
                      <>
                        <dt>Auth</dt>
                        <dd>{profile.authType}</dd>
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
