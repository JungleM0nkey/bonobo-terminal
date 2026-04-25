import classes from "./SortChips.module.css";

export type SortValue = "trendingScore" | "downloads" | "likes" | "lastModified";

interface Option {
  value: SortValue;
  label: string;
}

const OPTIONS: Option[] = [
  { value: "trendingScore", label: "Trending" },
  { value: "downloads", label: "Most downloaded" },
  { value: "likes", label: "Most liked" },
  { value: "lastModified", label: "Recently updated" },
];

interface SortChipsProps {
  value: SortValue;
  onChange: (next: SortValue) => void;
}

export function SortChips({ value, onChange }: SortChipsProps) {
  return (
    <div role="radiogroup" aria-label="Sort" className={classes.row}>
      {OPTIONS.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            className={`${classes.chip}${active ? ` ${classes.chipActive}` : ""}`}
            onClick={() => onChange(opt.value)}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
