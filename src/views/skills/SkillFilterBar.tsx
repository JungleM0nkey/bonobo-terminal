import { TextInput } from "@bonobo/ui";
import { IconSearch } from "@tabler/icons-react";
import { FILTER_CHIPS, type FilterChip } from "./useSkillsPageState.js";
import classes from "./SkillFilterBar.module.css";

interface Props {
  search: string;
  onSearchChange: (s: string) => void;
  activeFilter: FilterChip;
  onFilterChange: (f: FilterChip) => void;
  /** Per-chip counts used to dim chips that would yield zero matches. */
  counts: Record<FilterChip, number>;
}

export function SkillFilterBar({ search, onSearchChange, activeFilter, onFilterChange, counts }: Props) {
  return (
    <div className={classes.bar}>
      <TextInput
        variant="terminal"
        size="xs"
        value={search}
        placeholder="search · name or path"
        onChange={(e) => onSearchChange(e.currentTarget.value)}
        leftSection={<IconSearch size={12} stroke={1.5} />}
        className={classes.search}
      />
      {/*
        radiogroup, not tablist — these chips are a single-select filter, not
        switches between content panels (no role="tabpanel" on the other side,
        and no arrow-key navigation between siblings is wired). radio + radio
        is the WAI-ARIA mapping the AT user expects for "pick one of N."
      */}
      <div className={classes.chips} role="radiogroup" aria-label="Skill filters">
        {FILTER_CHIPS.map((chip) => {
          const active = activeFilter === chip.id;
          const n = counts[chip.id] ?? 0;
          const empty = n === 0 && chip.id !== "all";
          return (
            <button
              key={chip.id}
              type="button"
              role="radio"
              aria-checked={active}
              data-active={active || undefined}
              data-empty={empty || undefined}
              className={classes.chip}
              onClick={() => onFilterChange(chip.id)}
            >
              <span className={classes.chipLabel}>{chip.label}</span>
              <span className={classes.chipCount}>{n}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
