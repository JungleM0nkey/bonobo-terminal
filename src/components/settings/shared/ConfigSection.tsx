import type { ReactNode } from "react";
import { IconChevronDown } from "@tabler/icons-react";
import { StatusPulse, type PulseStatus } from "./StatusPulse.js";
import classes from "./ConfigSection.module.css";

interface ConfigSectionProps {
  /** Small icon rendered as the avatar anchor for the descending tree trunk.
   *  Render at size 12–14 to match the 14px header column. */
  icon: ReactNode;
  /** Section heading (9px mono caps via CSS). */
  title: string;
  /** Optional caption line below the title — same elevated surface, no gap. */
  subtitle?: string;
  status: PulseStatus;
  collapsed: boolean;
  onToggleCollapse: () => void;
  /** Optional inline buttons rendered to the LEFT of the chevron — e.g.
   *  Refresh / Add. Stops click propagation so the actions don't toggle
   *  collapse. Render small icon-buttons (14px) for consistency with the
   *  chevron. */
  headerActions?: ReactNode;
  /** Body slot — typically a `<div className={classes.serviceList}>` wrapping
   *  one or more `<div className={classes.treeRow}>` rows. */
  children: ReactNode;
}

/**
 * Generic elevated-header + descending-trunk shell. The visual contract
 * (header strip + status pulse + chevron + 3-segment trunk) is copied verbatim
 * from `RemoteProviderGroup` but stripped of model-domain props. KB is the
 * first non-remote-models consumer.
 *
 * The header is intentionally non-interactive aside from the chevron — there
 * is no whole-row click action. Future consumers needing a configure-click
 * affordance can extend the props (mirror `RemoteProviderGroup.onConfigure`).
 */
export function ConfigSection({
  icon,
  title,
  subtitle,
  status,
  collapsed,
  onToggleCollapse,
  headerActions,
  children,
}: ConfigSectionProps) {
  return (
    <div className={classes.section}>
      <div
        className={classes.groupLabel}
        data-expanded={!collapsed || undefined}
        data-has-subtext={(!collapsed && subtitle) || undefined}
      >
        <span className={classes.groupLabelLeft}>
          <span className={classes.icon}>{icon}</span>
          <span className={classes.title}>{title}</span>
          <StatusPulse status={status} className={classes.pulseInline} />
        </span>
        <span className={classes.groupStatus}>
          {headerActions && (
            <span
              className={classes.headerActions}
              onClick={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
            >
              {headerActions}
            </span>
          )}
          <button
            type="button"
            className={classes.chevronButton}
            onClick={onToggleCollapse}
            aria-label={collapsed ? `Expand ${title}` : `Collapse ${title}`}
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

      {!collapsed && subtitle && (
        <div className={classes.subtitle}>{subtitle}</div>
      )}

      {!collapsed && children}
    </div>
  );
}

/** Class names exposed for body content to align with the section's trunk
 *  geometry (trunk x=17, branch stub 9px, 26px content gutter). Re-exported
 *  so consumer files can spread these onto their own list/row wrappers
 *  without re-deriving the magic numbers. */
export const configSectionClasses = {
  /** Outermost wrapper around the rows — opens the 26px tree gutter. */
  serviceList: classes.serviceList,
  /** Per-row wrapper — paints the trunk slice + 9px branch stub. */
  treeRow: classes.treeRow,
};
