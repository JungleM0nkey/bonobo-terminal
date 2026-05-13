import type { ComponentType, CSSProperties } from "react";
import {
  IconClock,
  IconDownload,
  IconFlame,
  IconHeart,
} from "@tabler/icons-react";
import classes from "./SortChips.module.css";

export type SortValue = "trendingScore" | "downloads" | "likes" | "lastModified";

interface Option {
  value: SortValue;
  label: string;
  icon: ComponentType<{ size?: number; stroke?: number; style?: CSSProperties }>;
  /** Accent colour applied to the leading icon — semantic match to the
   *  metric so the four sort modes are distinguishable at a glance even
   *  before reading the label. CSS variables drive light/dark parity. */
  color: string;
}

const OPTIONS: Option[] = [
  { value: "trendingScore", label: "Trending", icon: IconFlame, color: "var(--bonobo-color-orange-5)" },
  { value: "downloads", label: "Most downloaded", icon: IconDownload, color: "var(--bonobo-color-blue-5)" },
  { value: "likes", label: "Most liked", icon: IconHeart, color: "var(--bonobo-color-pink-5, var(--bonobo-color-red-5))" },
  { value: "lastModified", label: "Recently updated", icon: IconClock, color: "var(--bonobo-color-cyan-5)" },
];

interface SortChipsProps {
  value: SortValue;
  onChange: (next: SortValue) => void;
  /** When true, render the chips stacked as a full-width column instead of
   *  a wrapping row. Used inside the facet sidebar so the four sort options
   *  read as a vertical list, matching the surrounding FacetRow layout. */
  vertical?: boolean;
}

export function SortChips({ value, onChange, vertical = false }: SortChipsProps) {
  return (
    <div
      role="radiogroup"
      aria-label="Sort"
      className={vertical ? classes.column : classes.row}
    >
      {OPTIONS.map((opt) => {
        const active = opt.value === value;
        const Icon = opt.icon;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            className={`${vertical ? classes.chipStacked : classes.chip}${active ? ` ${classes.chipActive}` : ""}`}
            onClick={() => onChange(opt.value)}
          >
            <Icon size={12} stroke={2} style={{ color: opt.color }} />
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}
