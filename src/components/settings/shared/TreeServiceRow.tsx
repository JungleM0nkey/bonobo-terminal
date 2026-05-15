import { useState, type ReactNode } from "react";
import { IconChevronRight } from "@tabler/icons-react";
import { StatusPulse, type PulseStatus } from "./StatusPulse.js";
import classes from "./TreeServiceRow.module.css";

interface MetaChip {
  key: string;
  text: string;
  title?: string;
  /** Tone variant — uses the same OS-tone palette as InfrastructureSettings
   *  so host rows can carry a coloured OS chip. Omit for the default dim
   *  border-text rendering. */
  tone?: "orange" | "red" | "blue" | "cyan" | "yellow" | "green" | "gray" | "dimmed";
}

interface TreeServiceRowProps {
  /** Service brand icon (12–14px). Either a tabler glyph or a styled
   *  wrapper span (for OS avatars, etc). Mounted on the left, before the
   *  label. */
  icon: ReactNode;
  /** Optional per-row reachability indicator rendered between the icon
   *  and the label. Use the shared `<StatusPulse>` vocabulary
   *  (connected / active / offline / error / unknown) so the glow tone
   *  stays consistent with the section header's pulse. */
  statusPulse?: PulseStatus;
  /** Service display name (mono semi-bold). */
  label: string;
  /** Right-aligned meta chips shown in the collapsed row — host, port,
   *  state, etc. Identical aesthetic to RemoteCatalogRow's `.metaChip`.
   *  Optional: omit for rows that carry all status in the parent section
   *  header (e.g. KB sections expose status via the section pulse instead). */
  metaChips?: MetaChip[];
  /** Optional warning chip rendered before the meta chips (e.g. "dim
   *  mismatch", "unreachable"). */
  warning?: { text: string; title?: string };
  /** Optional inline actions rendered between the meta chips and the
   *  row edge — e.g. a disconnect / close / delete button. Stops click
   *  propagation so the action doesn't toggle expand. */
  trailingActions?: ReactNode;
  /** Expanded body — typically an inline detail readout or edit form.
   *  Mounted only when expanded so onBlur handlers don't keep firing in
   *  collapsed rows. Omit to make the row non-expandable (chevron hidden). */
  children?: ReactNode;
  /** Force the initial expand state (e.g. open-by-default for the first
   *  unreachable host so the user sees the failure reason). Optional. */
  defaultExpanded?: boolean;
  /** Visual style — `"card"` (default) keeps the bordered/rounded card used
   *  by SSH/Knowledge sections; `"divider"` strips the row chrome and adds a
   *  bottom 1px divider so the section reads as a flush list. Toolbox-only. */
  variant?: "card" | "divider";
  /** Status-style chips rendered BEFORE the label (between the pulse and the
   *  label text). Visually identical to `metaChips` — kept separate so the
   *  caller controls placement. Use for badges that describe what the row IS
   *  (risk tier, access level, tool count) vs metaChips for properties. */
  leadingChips?: MetaChip[];
  /** Dim 2nd-line subtitle under the label. Currently used by toolbox MCP /
   *  CLI-MCP rows to surface the transport (sse / stdio / streamable-http). */
  subtext?: string;
}

/**
 * Generic tree row inside a `<ConfigSection>`. Collapsed state shows a
 * compact `chevron + icon + label + meta-chips + actions` line; clicking
 * the header expands to reveal the supplied detail body below.
 *
 * Header is fixed-height 28px so `ConfigSection.module.css`'s
 * `.treeRow::after { top: 14px }` branch stub anchors at the header
 * midline regardless of expand state.
 */
export function TreeServiceRow({
  icon,
  statusPulse,
  label,
  metaChips = [],
  warning,
  trailingActions,
  children,
  defaultExpanded = false,
  variant = "card",
  leadingChips = [],
  subtext,
}: TreeServiceRowProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const expandable = children !== undefined;

  return (
    <div
      className={classes.row}
      data-expanded={expanded || undefined}
      data-variant={variant}
    >
      <button
        type="button"
        className={classes.header}
        onClick={expandable ? () => setExpanded((v) => !v) : undefined}
        aria-expanded={expandable ? expanded : undefined}
        disabled={!expandable}
      >
        <span
          className={classes.chevron}
          data-open={expanded || undefined}
          data-hidden={!expandable || undefined}
        >
          <IconChevronRight size={11} />
        </span>
        <span className={classes.icon}>{icon}</span>
        {statusPulse && (
          <StatusPulse status={statusPulse} className={classes.pulse} />
        )}
        {leadingChips.length > 0 && (
          <span className={classes.leadingChips}>
            {leadingChips.map((chip) => (
              <span
                key={chip.key}
                className={classes.metaChip}
                data-tone={chip.tone}
                title={chip.title}
              >
                {chip.text}
              </span>
            ))}
          </span>
        )}
        <span className={classes.labelCol}>
          <span className={classes.label}>{label}</span>
          {subtext && <span className={classes.subtext}>{subtext}</span>}
        </span>
        <span className={classes.metaList}>
          {warning && (
            <span
              className={`${classes.metaChip} ${classes.metaChipWarning}`}
              title={warning.title}
            >
              {warning.text}
            </span>
          )}
          {metaChips.map((chip) => (
            <span
              key={chip.key}
              className={classes.metaChip}
              data-tone={chip.tone}
              title={chip.title}
            >
              {chip.text}
            </span>
          ))}
        </span>
        {trailingActions && (
          <span
            className={classes.actions}
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
          >
            {trailingActions}
          </span>
        )}
      </button>

      {expandable && expanded && <div className={classes.body}>{children}</div>}
    </div>
  );
}
