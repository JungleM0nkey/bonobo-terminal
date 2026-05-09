import animations from "../../styles/animations.module.css";
import classes from "./PanelLoading.module.css";

interface PanelLoadingProps {
  /**
   * Layout shape of the skeleton.
   * - `spinner` (default): single shimmer dot, centered. Use for small panels
   *   or generic Suspense fallbacks where the inner layout is unknown.
   * - `list`: N skeleton rows (avatar + 2 text lines). Use for InstalledTab,
   *   BrowseTab, KnowledgeView, anything that renders a vertical list.
   * - `detail`: header band + 3 body lines. Use for ModelDetailWindow,
   *   DocumentViewerWindow, and similar floating-window detail surfaces.
   */
  variant?: "spinner" | "list" | "detail";
  /** Number of skeleton rows for `list` variant. Default 6. */
  rows?: number;
  /** Per-row height for `list` variant. Default 56 (matches InstalledTab). */
  rowHeight?: number;
  /** Hold the layout open at this height to avoid jump on swap-in. */
  minHeight?: number | string;
  /** Screen-reader label. Default "Loading". */
  label?: string;
}

export function PanelLoading({
  variant = "spinner",
  rows = 6,
  rowHeight = 56,
  minHeight,
  label = "Loading",
}: PanelLoadingProps) {
  const rootStyle = minHeight !== undefined ? { minHeight } : undefined;

  return (
    <div
      className={`${classes.root} ${classes[variant]}`}
      style={rootStyle}
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <span className={classes.srOnly}>{label}…</span>
      {variant === "spinner" && (
        <div className={`${classes.spinnerDot} ${animations.shimmer}`} aria-hidden="true" />
      )}
      {variant === "list" && (
        <>
          {Array.from({ length: rows }, (_, i) => (
            <div key={i} className={classes.row} style={{ height: rowHeight }} aria-hidden="true">
              <div className={`${classes.rowAvatar} ${animations.shimmer}`} />
              <div className={classes.rowLines}>
                <div className={`${classes.lineLong} ${animations.shimmer}`} />
                <div className={`${classes.lineShort} ${animations.shimmer}`} />
              </div>
            </div>
          ))}
        </>
      )}
      {variant === "detail" && (
        <>
          <div className={`${classes.detailHeader} ${animations.shimmer}`} aria-hidden="true" />
          <div className={`${classes.detailLine} ${classes.detailLineWide} ${animations.shimmer}`} aria-hidden="true" />
          <div className={`${classes.detailLine} ${classes.detailLineMid} ${animations.shimmer}`} aria-hidden="true" />
          <div className={`${classes.detailLine} ${classes.detailLineShort} ${animations.shimmer}`} aria-hidden="true" />
        </>
      )}
    </div>
  );
}
