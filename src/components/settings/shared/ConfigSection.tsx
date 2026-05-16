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
 * The entire header bar is the toggle target (button semantics on the outer
 * element), so the user can click anywhere on the strip — title, pulse, or
 * chevron — to expand/collapse. `headerActions` stops propagation so action
 * buttons don't accidentally toggle.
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
        role="button"
        tabIndex={0}
        className={classes.groupLabel}
        data-expanded={!collapsed || undefined}
        data-has-subtext={(!collapsed && subtitle) || undefined}
        onClick={onToggleCollapse}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onToggleCollapse();
          }
        }}
        aria-label={collapsed ? `Expand ${title}` : `Collapse ${title}`}
        aria-expanded={!collapsed}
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
          <span className={classes.chevronIcon} aria-hidden="true">
            <IconChevronDown
              size={10}
              className={classes.groupChevron}
              data-open={!collapsed || undefined}
            />
          </span>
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
  /** Flush-list modifier — pairs with `<TreeServiceRow variant="divider">`.
   *  Strips the 8px inter-row gap so rows stack with shared 1px dividers,
   *  and hides the last-row bottom divider. Use ALONGSIDE `.serviceList`. */
  serviceListFlush: classes.serviceListFlush,
  /** Per-row wrapper — paints the trunk slice + 9px branch stub. */
  treeRow: classes.treeRow,
};
