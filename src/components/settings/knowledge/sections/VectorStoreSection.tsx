import type { ReactNode } from "react";
import { TextInput } from "@bonobo/ui";
import { IconDatabase } from "@tabler/icons-react";
import {
  ConfigSection,
  configSectionClasses,
} from "../../shared/ConfigSection.js";
import type { PulseStatus } from "../../shared/StatusPulse.js";
import type { KnowledgeConfig } from "../../../../types/knowledge.js";
import { TreeServiceRow } from "../../shared/TreeServiceRow.js";

interface VectorStoreSectionProps {
  form: KnowledgeConfig;
  status: PulseStatus;
  collapsed: boolean;
  onToggleCollapse: () => void;
  /** Mutate one field locally — no save. */
  onFieldChange: (
    key: "url" | "collection",
    value: string,
  ) => void;
  /** Persist current form. Called on TextInput blur. */
  onFlush: () => void;
  /** When set, render an inline warning chip on the row. */
  dimMismatchActive: boolean;
  /** Optional inline test affordance rendered in the section header. */
  headerActions?: ReactNode;
}

export function VectorStoreSection({
  form,
  status,
  collapsed,
  onToggleCollapse,
  onFieldChange,
  onFlush,
  dimMismatchActive,
  headerActions,
}: VectorStoreSectionProps) {
  const vs = form.vectorStore;

  return (
    <ConfigSection
      icon={<IconDatabase size={12} />}
      title="Vector Store"
      status={status}
      collapsed={collapsed}
      onToggleCollapse={onToggleCollapse}
      headerActions={headerActions}
    >
      <div className={configSectionClasses.serviceList}>
        <div className={configSectionClasses.treeRow}>
          <TreeServiceRow
            icon={<IconDatabase size={12} />}
            label="Qdrant"
            warning={
              dimMismatchActive
                ? { text: "dim mismatch", title: "Collection vector size does not match the embedding model" }
                : undefined
            }
          >
            <TextInput
              label="Host"
              size="xs"
              variant="terminal"
              value={vs.url}
              onChange={(e) => onFieldChange("url", e.currentTarget.value)}
              onBlur={onFlush}
              placeholder="http://192.168.30.50:6333"
            />
            <TextInput
              label="Collection"
              size="xs"
              variant="terminal"
              value={vs.collection}
              onChange={(e) => onFieldChange("collection", e.currentTarget.value)}
              onBlur={onFlush}
              placeholder="memories"
            />
          </TreeServiceRow>
        </div>
      </div>
    </ConfigSection>
  );
}
