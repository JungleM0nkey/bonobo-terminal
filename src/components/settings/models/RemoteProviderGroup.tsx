import type { ReactNode } from "react";
import { IconChevronDown, IconCloud } from "@tabler/icons-react";
import type { RemoteProvider } from "@bonobo/shared-schemas";
import { ProviderAvatar } from "../../../views/models/components/ProviderAvatar.js";
import { formatQuotaRenewal } from "./modelPanelTypes.js";
import classes from "./RemoteProviderGroup.module.css";

export interface ProviderStatus {
  connected: boolean;
  error?: string;
  needsKey?: boolean;
  quota?: { limit: number; requests: number; renewsAt: string } | null;
}

interface RemoteProviderGroupProps {
  /** Display name from the preset (e.g. "Synthetic"). Used as the section
   *  heading and the catalog-lookup key for `remoteProvider`. */
  provider: string;
  /** Catalog entry from `useRemoteModelsStore`. When present, drives the
   *  brand-favicon avatar; when absent (still loading or unknown provider),
   *  falls back to a neutral cloud glyph. */
  remoteProvider: RemoteProvider | null;
  status: ProviderStatus | undefined;
  /** True when one of this provider's presets is the currently active model.
   *  Drives the header's status pulse: a stronger green glow when also
   *  connected, or amber when the active provider is offline. The visual
   *  replaces the per-row ACTIVE badge that previously lived on the model
   *  card itself — the row keeps its 2px green leading edge to mark which
   *  specific model is in use. */
  hasActiveModel: boolean;
  usage:
    | { spent: number; budget: number; inputTokens: number; outputTokens: number }
    | undefined;
  syntheticQuota: { limit: number; requests: number; renewsAt: string } | null;
  collapsed: boolean;
  onToggleCollapse: () => void;
  /** Primary header-click action — opens this provider in Models > Remote.
   *  When set, clicking anywhere on the header (other than the chevron)
   *  fires this; the chevron always toggles collapse. When omitted, the
   *  whole header falls back to toggling collapse so the section is
   *  never left without an interactive affordance. Caller is expected to
   *  close the Settings drawer and switch the right panel to Models >
   *  Remote focused on this provider. */
  onConfigure?: () => void;
  /** Body of the section (the draggable model-card list). Rendered below
   *  the header when not collapsed. Owning the drag wiring at the
   *  `ModelPanel` level keeps this component pure-layout. */
  children: ReactNode;
}

/** Provider section in the Settings Providers tab. Header carries the
 *  brand favicon + provider name + connection status + chevron; a thin
 *  usage row sits directly below the title (when the provider has spend
 *  metrics or a request quota). Body is the caller-supplied model list. */
export function RemoteProviderGroup({
  provider,
  remoteProvider,
  status,
  hasActiveModel,
  usage,
  syntheticQuota,
  collapsed,
  onToggleCollapse,
  onConfigure,
  children,
}: RemoteProviderGroupProps) {
  const isConnected = status?.connected === true;

  const pulseStatus = hasActiveModel
    ? isConnected ? "active" : "active-offline"
    : isConnected ? "connected" : "offline";

  let usageSummary: string | null = null;
  if (syntheticQuota) {
    usageSummary = `${syntheticQuota.requests}/${syntheticQuota.limit} · ${formatQuotaRenewal(syntheticQuota.renewsAt)}`;
  } else if (usage && usage.budget > 0) {
    const remaining = Math.max(0, usage.budget - usage.spent);
    usageSummary = `$${usage.spent.toFixed(2)} / $${usage.budget.toFixed(0)} · $${remaining.toFixed(2)} left`;
  }

  const handleChevronClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    onToggleCollapse();
  };

  // Only the left cluster (avatar + name + status dot) is clickable, and
  // only when `onConfigure` is provided. The chevron is a separate sibling
  // button that toggles collapse. The header strip itself is non-interactive
  // — no whole-row click, no double affordance with the chevron.
  const labelLeftContent = (
    <>
      {remoteProvider ? (
        <ProviderAvatar
          provider={remoteProvider}
          size={14}
          className={classes.providerAvatar}
        />
      ) : (
        <IconCloud size={12} className={classes.providerFallbackIcon} />
      )}
      <span className={classes.providerName}>{provider}</span>
      <span
        className={classes.statusPulse}
        data-status={pulseStatus}
      />
    </>
  );

  return (
    <div className={classes.providerSection}>
      <div
        className={classes.groupLabel}
        data-expanded={!collapsed || undefined}
        data-has-subtext={(!collapsed && usageSummary) || undefined}
      >
        {onConfigure ? (
          <button
            type="button"
            className={classes.groupLabelLeft}
            onClick={onConfigure}
            aria-label={`Open ${provider} in Models › Remote`}
          >
            {labelLeftContent}
          </button>
        ) : (
          <span className={classes.groupLabelLeft}>{labelLeftContent}</span>
        )}
        <span className={classes.groupStatus}>
          <button
            type="button"
            className={classes.chevronButton}
            onClick={handleChevronClick}
            aria-label={collapsed ? `Expand ${provider}` : `Collapse ${provider}`}
            aria-expanded={!collapsed}
          >
            <IconChevronDown
              size={10}
              className={classes.groupChevron}
              data-open={!collapsed || undefined}
            />
          </button>
        </span>
      </div>

      {!collapsed && usageSummary && (
        <div className={classes.usageRow}>{usageSummary}</div>
      )}

      {!collapsed && children}

      {!collapsed && status && !isConnected && status.error && !status.needsKey && (
        <div className={classes.errorText}>{status.error}</div>
      )}
    </div>
  );
}
