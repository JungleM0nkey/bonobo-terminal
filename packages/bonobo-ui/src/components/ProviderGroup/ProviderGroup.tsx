import { IconChevronDown } from "@tabler/icons-react";
import type { ModelPreset } from "../../types/modelPreset";
import { formatQuotaRenewal } from "../../types/modelPreset";
import { PresetCard } from "../PresetCard/PresetCard";
import classes from "./ModelPanel.module.css";

export interface ProviderStatus {
  connected: boolean;
  error?: string;
  needsKey?: boolean;
  quota?: { limit: number; requests: number; renewsAt: string } | null;
}

export interface ProviderGroupProps {
  provider: string;
  presets: ModelPreset[];
  status: ProviderStatus | undefined;
  usage: { spent: number; budget: number; inputTokens: number; outputTokens: number } | undefined;
  syntheticQuota: { limit: number; requests: number; renewsAt: string } | null;
  activePresetId: string | null;
  swapping: boolean;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onSwap: (presetId: string) => void;
}

export function ProviderGroup({
  provider,
  presets,
  status,
  usage,
  syntheticQuota,
  activePresetId,
  swapping,
  collapsed,
  onToggleCollapse,
  onSwap,
}: ProviderGroupProps) {
  const isConnected = status?.connected === true;

  // Build usage summary for the header
  let usageSummary: string | null = null;
  if (syntheticQuota) {
    usageSummary = `${syntheticQuota.requests}/${syntheticQuota.limit} \u00b7 ${formatQuotaRenewal(syntheticQuota.renewsAt)}`;
  } else if (usage && usage.budget > 0) {
    const remaining = Math.max(0, usage.budget - usage.spent);
    usageSummary = `$${usage.spent.toFixed(2)} / $${usage.budget.toFixed(0)} \u00b7 $${remaining.toFixed(2)} left`;
  }

  return (
    <div className={classes.providerSection}>
      <div className={classes.presetList}>
        {/* Collapsible provider header with usage */}
        <button
          type="button"
          className={classes.presetGroupLabel}
          onClick={onToggleCollapse}
        >
          <span className={classes.groupLabelLeft}>
            <span
              className={classes.statusPulse}
              data-status={isConnected ? "connected" : "offline"}
            />
            {provider}
          </span>
          <span className={classes.groupStatus}>
            {usageSummary && <span className={classes.quotaText}>{usageSummary}</span>}
            {!usageSummary && (
              <span className={classes.statusTextMuted}>
                {isConnected ? "connected" : status?.needsKey ? "no key" : "offline"}
              </span>
            )}
            <IconChevronDown size={10} className={classes.groupChevron} data-open={!collapsed || undefined} />
          </span>
        </button>

        {/* Collapsible model list */}
        {!collapsed && presets.map((p) => {
          const isActive = p.id === activePresetId;
          const isDisabled = swapping || (!isConnected && !isActive);
          const isLoading = p.id === activePresetId && swapping;
          return (
            <PresetCard
              key={p.id}
              preset={p}
              mode="remote"
              isActive={isActive}
              isLoading={isLoading}
              disabled={isDisabled}
              onSelect={onSwap}
            />
          );
        })}
      </div>

      {/* Error display (hide when it's just "no key set") */}
      {!collapsed && status && !isConnected && status.error && !status.needsKey && (
        <div className={classes.errorText}>{status.error}</div>
      )}
    </div>
  );
}
