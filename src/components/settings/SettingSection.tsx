import { useId, useState, type KeyboardEvent, type ReactNode, type CSSProperties } from "react";
import { IconChevronRight } from "@tabler/icons-react";
import classes from "./SettingSection.module.css";

interface SettingSectionProps {
  icon?: ReactNode;
  /** When omitted (with no icon), the section renders headerless — useful for a
   *  single flat list of rows without a category banner. */
  title?: string;
  /** Optional action slot — typically an `<SettingSectionAddBtn />` or similar. */
  action?: ReactNode;
  /** Optional strip rendered directly under the title row, inside the same
   *  header group. Shares no inter-element seam with the title (both live
   *  in `.headerGroup` with `gap: 0`), so it reads as a continuation of the
   *  header rather than the first body row. */
  subheader?: ReactNode;
  /** When true, header becomes a toggle with chevron. */
  collapsible?: boolean;
  /** Initial open state when collapsible. Ignored otherwise. Default: true. */
  defaultOpen?: boolean;
  /** When true, the section drops its 10px top margin AND its top border
   *  so it can stack flush against the section above. Used in the toolbox
   *  tab to merge Built-in / External / Infrastructure into one block. */
  tight?: boolean;
  children?: ReactNode;
}

export function SettingSection({
  icon,
  title,
  action,
  subheader,
  collapsible,
  defaultOpen = true,
  tight,
  children,
}: SettingSectionProps) {
  const [open, setOpen] = useState(defaultOpen);
  const isOpen = !collapsible || open;
  const bodyId = useId();

  const toggle = () => setOpen((o) => !o);
  const onHeaderKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      toggle();
    }
  };

  const hasHeader = Boolean(title || icon);
  const headerInner = (
    <>
      {collapsible && (
        <IconChevronRight size={10} className={classes.headerChevron} data-open={open || undefined} />
      )}
      {icon && <span className={classes.headerIcon}>{icon}</span>}
      {title && <span className={classes.headerTitle}>{title}</span>}
      {action && (
        <span className={classes.headerAction} onClick={(e) => e.stopPropagation()}>
          {action}
        </span>
      )}
    </>
  );

  return (
    <div className={classes.section} data-tight={tight || undefined}>
      {hasHeader && (
        <div className={classes.headerGroup}>
          {collapsible ? (
            <div
              className={classes.header}
              data-collapsible
              role="button"
              tabIndex={0}
              aria-expanded={open}
              aria-controls={bodyId}
              onClick={toggle}
              onKeyDown={onHeaderKeyDown}
            >
              {headerInner}
            </div>
          ) : (
            <div className={classes.header}>{headerInner}</div>
          )}
          {subheader && isOpen && (
            <div
              className={classes.subheader}
              onClick={(e) => e.stopPropagation()}
            >
              {subheader}
            </div>
          )}
        </div>
      )}
      {isOpen && <div id={bodyId}>{children}</div>}
    </div>
  );
}

/* ── Row primitives ──────────────────────────────────────── */

interface SettingRowProps {
  label: ReactNode;
  description?: string;
  children?: ReactNode;
  onClick?: () => void;
  active?: boolean;
  disabled?: boolean;
  style?: CSSProperties;
}

/** Standard label + control row. The control goes in `children`. */
export function SettingRow({ label, description, children, onClick, active, disabled, style }: SettingRowProps) {
  if (onClick) {
    return (
      <button
        type="button"
        className={classes.row}
        data-clickable
        data-active={active || undefined}
        data-disabled={disabled || undefined}
        onClick={onClick}
        disabled={disabled}
        style={style}
      >
        <span className={classes.rowLabelCol}>
          <span className={classes.rowLabel}>{label}</span>
          {description && <span className={classes.rowDesc}>{description}</span>}
        </span>
        {children && <span className={classes.rowControl}>{children}</span>}
      </button>
    );
  }
  return (
    <div
      className={classes.row}
      data-active={active || undefined}
      data-disabled={disabled || undefined}
      style={style}
    >
      <span className={classes.rowLabelCol}>
        <span className={classes.rowLabel}>{label}</span>
        {description && <span className={classes.rowDesc}>{description}</span>}
      </span>
      {children && <span className={classes.rowControl}>{children}</span>}
    </div>
  );
}

/** Full-width block (no label/control split). Use for custom content that still needs
 *  the section's row background/border rhythm. */
export function SettingBlock({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return <div className={classes.block} style={style}>{children}</div>;
}

/** 18px add/+ button designed to sit in a section's action slot. */
export function SettingSectionAddBtn({
  onClick,
  title,
  children,
}: {
  onClick: () => void;
  title?: string;
  children: ReactNode;
}) {
  return (
    <button type="button" className={classes.headerAddBtn} onClick={onClick} title={title}>
      {children}
    </button>
  );
}

/** Exposed for cases that need the row class without wrapping in React (e.g. third-party lists). */
export const settingRowClass = classes.row;
export const settingBlockClass = classes.block;
