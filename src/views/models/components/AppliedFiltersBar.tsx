import type { ComponentType } from "react";
import { IconX } from "@tabler/icons-react";
import classes from "./AppliedFiltersBar.module.css";

/**
 * One pill in the applied-filters bar. Carries its own removal callback so
 * each filter-state shape (Browse / Installed / Remote) can wire chips to
 * whatever its underlying `Set<X>` looks like without the bar caring.
 */
export interface AppliedChip {
  key: string;
  label: string;
  icon: ComponentType<{ size?: number; stroke?: number }>;
  onRemove: () => void;
}

interface AppliedFiltersBarProps {
  chips: AppliedChip[];
  /** Resets every filter + the search query. Disabled when there's nothing
   *  to clear (caller-controlled — pass a no-op + `disabled` if needed). */
  onClearAll: () => void;
}

export function AppliedFiltersBar({ chips, onClearAll }: AppliedFiltersBarProps) {
  return (
    <div className={classes.appliedBar}>
      <span className={classes.appliedLabel}>Filters</span>
      <div className={classes.appliedChips}>
        {chips.map(({ key, label, icon: Icon, onRemove }) => (
          <button
            type="button"
            key={key}
            className={classes.appliedChip}
            onClick={onRemove}
            aria-label={`Remove filter ${label}`}
          >
            <Icon size={11} stroke={2} />
            <span>{label}</span>
            <IconX size={11} stroke={2.5} className={classes.appliedChipClose} />
          </button>
        ))}
      </div>
      <button type="button" className={classes.appliedClear} onClick={onClearAll}>
        Clear all
      </button>
    </div>
  );
}
