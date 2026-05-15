import classes from "./SettingsSkeleton.module.css";

interface SettingsSkeletonProps {
  /** Number of skeleton rows. Default 3 (matches the toolbox reference). */
  rows?: number;
  /** Per-row height in pixels. Default 36 (matches the toolbox reference). */
  rowHeight?: number;
  /**
   * Drops the outer 8px vertical padding so the skeleton fits flush inside
   * a section body that already provides its own padding (e.g. the
   * infrastructure sections, where the skeleton replaces an inline text
   * node rather than the whole panel).
   */
  noPadding?: boolean;
  /** Screen-reader label. Default "Loading". */
  label?: string;
}

/**
 * Standard loading skeleton for the Settings drawer. Renders N stacked
 * pulse-fading rectangles, matching the toolbox tab's loading state. Use
 * this anywhere a settings tab is fetching its initial data — replaces
 * ad-hoc "Loading…" / "Reading X…" text nodes with a uniform skeleton.
 */
export function SettingsSkeleton({
  rows = 3,
  rowHeight = 36,
  noPadding = false,
  label = "Loading",
}: SettingsSkeletonProps) {
  const rootClass = noPadding
    ? `${classes.list} ${classes.flush}`
    : classes.list;

  return (
    <div role="status" aria-live="polite" aria-busy="true" className={rootClass}>
      <span className={classes.srOnly}>{label}…</span>
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          className={classes.card}
          style={{ height: rowHeight }}
          aria-hidden="true"
        />
      ))}
    </div>
  );
}
