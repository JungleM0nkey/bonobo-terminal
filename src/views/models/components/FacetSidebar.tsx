import {
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import { SquareToggle } from "@bonobo/ui";
import { IconChevronDown } from "@tabler/icons-react";
import classes from "./FacetSidebar.module.css";

// Re-exported so Browse / Installed / Remote can use the same row primitive
// when building their per-section bodies without each tab needing its own
// copy of the toggle+label layout + hover affordance.

interface FacetRowProps {
  label: string;
  checked: boolean;
  onChange: () => void;
  disabled?: boolean;
  /** Optional element rendered between the click target and the label —
   *  e.g. a capability badge icon that visually links the row to the chip
   *  shown on the result cards. */
  leftIcon?: ReactNode;
}

export function FacetRow({
  label,
  checked,
  onChange,
  disabled = false,
  leftIcon,
}: FacetRowProps) {
  const handleLabelClick = () => {
    if (!disabled) onChange();
  };
  return (
    <div className={classes.facetRow}>
      <span
        role="presentation"
        onClick={handleLabelClick}
        className={`${classes.facetLabel}${disabled ? ` ${classes.disabled}` : ""}`}
      >
        {leftIcon && <span className={classes.facetLabelIcon}>{leftIcon}</span>}
        <span className={classes.facetLabelText}>{label}</span>
      </span>
      <SquareToggle
        checked={checked}
        onChange={onChange}
        disabled={disabled}
        size="xs"
        aria-label={label}
      />
    </div>
  );
}

export interface FacetSectionDef<K extends string> {
  key: K;
  icon: ComponentType<{ size?: number; stroke?: number }>;
  title: string;
  /** Body renderer — caller supplies `<FacetRow>` children (or anything else). */
  render: () => ReactNode;
  /** Skip the section entirely (e.g. quants list is empty for the current
   *  result set). Prefer this over conditional inclusion in the `sections`
   *  array so the collapse state for adjacent sections stays stable. */
  hidden?: boolean;
}

interface FacetSidebarProps<K extends string> {
  sections: FacetSectionDef<K>[];
  defaultCollapsed?: Partial<Record<K, boolean>>;
}

/**
 * Shared sidebar shell — manages per-section collapse state internally so
 * consumers don't have to thread it. Used by Browse and (after Phase 4)
 * Installed and Remote.
 *
 * Each section animates open/closed via a `grid-template-rows: 0fr ↔ 1fr`
 * trick (see `.facetBody` styles); collapsing one section does NOT cause
 * the legends below it to teleport — they shrink in place with the same
 * timing as the chevron rotation. The clicked legend is scrolled back
 * into view on toggle so its viewport y-coordinate stays stable when a
 * section above is collapsed.
 */
export function FacetSidebar<K extends string>({
  sections,
  defaultCollapsed,
}: FacetSidebarProps<K>) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    for (const s of sections) {
      init[s.key] = defaultCollapsed?.[s.key] ?? false;
    }
    return init;
  });

  const toggle = (key: K) =>
    setCollapsed((prev) => ({ ...prev, [key]: !prev[key] }));

  return (
    <div className={classes.sidebar}>
      {sections.map((section) => {
        if (section.hidden) return null;
        return (
          <FacetSection
            key={section.key}
            icon={section.icon}
            title={section.title}
            collapsed={collapsed[section.key] === true}
            onToggle={() => toggle(section.key)}
          >
            {section.render()}
          </FacetSection>
        );
      })}
    </div>
  );
}

interface FacetSectionProps {
  icon: ComponentType<{ size?: number; stroke?: number }>;
  title: string;
  collapsed: boolean;
  onToggle: () => void;
  children: ReactNode;
}

function FacetSection({
  icon: Icon,
  title,
  collapsed,
  onToggle,
  children,
}: FacetSectionProps) {
  const legendRef = useRef<HTMLButtonElement | null>(null);
  const initialRef = useRef(true);

  useLayoutEffect(() => {
    if (initialRef.current) {
      initialRef.current = false;
      return;
    }
    legendRef.current?.scrollIntoView({ block: "nearest" });
  }, [collapsed]);

  return (
    <fieldset className={classes.facetGroup}>
      <button
        ref={legendRef}
        type="button"
        className={classes.facetLegendButton}
        aria-expanded={!collapsed}
        onClick={onToggle}
      >
        <legend className={classes.facetLegend}>
          <Icon size={12} stroke={2} />
          <span>{title}</span>
        </legend>
        <IconChevronDown
          size={12}
          stroke={2}
          className={`${classes.facetChevron}${collapsed ? ` ${classes.facetChevronCollapsed}` : ""}`}
        />
      </button>
      <div
        className={`${classes.facetBody}${collapsed ? ` ${classes.facetBodyCollapsed}` : ""}`}
        aria-hidden={collapsed}
        inert={collapsed}
      >
        <div className={classes.facetBodyInner}>{children}</div>
      </div>
    </fieldset>
  );
}
