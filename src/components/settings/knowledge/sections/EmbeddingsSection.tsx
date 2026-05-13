import type { ReactNode } from "react";
import { TextInput } from "@bonobo/ui";
import { IconSparkles } from "@tabler/icons-react";
import {
  ConfigSection,
  configSectionClasses,
} from "../../shared/ConfigSection.js";
import type { PulseStatus } from "../../shared/StatusPulse.js";
import type { KnowledgeConfig } from "../../../../types/knowledge.js";
import { TreeServiceRow } from "../../shared/TreeServiceRow.js";

interface EmbeddingsSectionProps {
  form: KnowledgeConfig;
  status: PulseStatus;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onFieldChange: (
    key: "baseUrl" | "model" | "dimensions",
    value: string | number | null,
  ) => void;
  onFlush: () => void;
  dimMismatchActive: boolean;
  /** Optional inline test affordance rendered in the section header. */
  headerActions?: ReactNode;
}

export function EmbeddingsSection({
  form,
  status,
  collapsed,
  onToggleCollapse,
  onFieldChange,
  onFlush,
  dimMismatchActive,
  headerActions,
}: EmbeddingsSectionProps) {
  const em = form.embeddings;

  return (
    <ConfigSection
      icon={<IconSparkles size={12} />}
      title="Embeddings"
      status={status}
      collapsed={collapsed}
      onToggleCollapse={onToggleCollapse}
      headerActions={headerActions}
    >
      <div className={configSectionClasses.serviceList}>
        <div className={configSectionClasses.treeRow}>
          <TreeServiceRow
            icon={<IconSparkles size={12} />}
            label="Ollama"
            warning={
              dimMismatchActive
                ? { text: "dim mismatch", title: "Model dimension does not match the stored collection" }
                : undefined
            }
          >
            <TextInput
              label="Host"
              size="xs"
              variant="terminal"
              value={em.baseUrl}
              onChange={(e) => onFieldChange("baseUrl", e.currentTarget.value)}
              onBlur={onFlush}
              placeholder="http://192.168.30.50:11434"
            />
            <TextInput
              label="Model"
              size="xs"
              variant="terminal"
              value={em.model}
              onChange={(e) => onFieldChange("model", e.currentTarget.value)}
              onBlur={onFlush}
              placeholder="argus-ai/pplx-embed-v1-0.6b:q8_0"
            />
            <TextInput
              label="Dimensions"
              size="xs"
              variant="terminal"
              value={em.dimensions == null ? "" : String(em.dimensions)}
              onChange={(e) => {
                const raw = e.currentTarget.value.trim();
                if (raw === "") {
                  onFieldChange("dimensions", null);
                  return;
                }
                // Guard against NaN: Number.parseInt("abc",10) → NaN,
                // which JSON.stringify serializes as `null`, silently
                // resetting the configured dimension to "auto". Only
                // commit valid positive integers.
                const parsed = Number.parseInt(raw, 10);
                if (Number.isFinite(parsed) && parsed > 0) {
                  onFieldChange("dimensions", parsed);
                }
              }}
              onBlur={onFlush}
              placeholder="auto"
            />
          </TreeServiceRow>
        </div>
      </div>
    </ConfigSection>
  );
}
