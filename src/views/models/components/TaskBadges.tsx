import type { ComponentType } from "react";
import classes from "./TaskBadges.module.css";

export interface TaskOption {
  id: string;
  label: string;
  icon: ComponentType<{ size?: number; stroke?: number }>;
}

interface Props {
  options: TaskOption[];
  selected: Set<string>;
  onToggle: (id: string) => void;
}

/**
 * Multi-select badge grid used by the Browse tab's Tasks facet. Each task
 * renders as a compact pill — leading icon plus label — and toggles
 * selection on click. The grid wraps so longer labels (Sentence Similarity,
 * Automatic Speech Recognition) flow naturally into a second row inside the
 * 220px sidebar without forcing horizontal scroll.
 *
 * Visually parallel to <SortChips>, but multi-select instead of radio: the
 * active state is a soft cyan fill + matching icon tint rather than the
 * dark-5 background used by Sort. The cyan tracks the same accent palette
 * the capability badges below the model cards use, so a selected task in
 * the sidebar reads as the same affordance as the capability chip that
 * eventually shows up in <AppliedFiltersBar>.
 */
export function TaskBadges({ options, selected, onToggle }: Props) {
  return (
    <div className={classes.row}>
      {options.map(({ id, label, icon: Icon }) => {
        const active = selected.has(id);
        return (
          <button
            key={id}
            type="button"
            aria-pressed={active}
            className={`${classes.badge}${active ? ` ${classes.badgeActive}` : ""}`}
            onClick={() => onToggle(id)}
          >
            <Icon size={12} stroke={2} />
            <span>{label}</span>
          </button>
        );
      })}
    </div>
  );
}
