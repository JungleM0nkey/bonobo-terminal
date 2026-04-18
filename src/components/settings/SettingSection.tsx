import { useId, useState, type KeyboardEvent, type ReactNode, type CSSProperties } from "react";
import { IconChevronRight } from "@tabler/icons-react";
import classes from "./SettingSection.module.css";

interface SettingSectionProps {
  icon?: ReactNode;
  title: string;
  /** Optional action slot — typically an `<SettingSectionAddBtn />` or similar. */
  action?: ReactNode;
  /** When true, header becomes a toggle with chevron. */
  collapsible?: boolean;
  /** Initial open state when collapsible. Ignored otherwise. Default: true. */
  defaultOpen?: boolean;
  children?: ReactNode;
}

export function SettingSection({
  icon,
  title,
  action,
  collapsible,
  defaultOpen = true,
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

  const headerInner = (
    <>
      {collapsible && (
        <IconChevronRight size={10} className={classes.headerChevron} data-open={open || undefined} />
      )}
      {icon && <span className={classes.headerIcon}>{icon}</span>}
      <span className={classes.headerTitle}>{title}</span>
      {action && (
        <span className={classes.headerAction} onClick={(e) => e.stopPropagation()}>
          {action}
        </span>
      )}
    </>
  );

  return (
    <div className={classes.section}>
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
