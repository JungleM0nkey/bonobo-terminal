import { useLayoutEffect, useRef, useState } from "react";

/**
 * Tracks whether a horizontally-scrolling tab strip should collapse labels to
 * icons. Hysteresis: once compact, stays compact until clientWidth recovers
 * past the recorded full width — prevents flicker as the panel resizes.
 *
 * Returns a boolean and re-measures when {@link tabCount} changes (so adding
 * or removing tabs reliably re-evaluates the compact state).
 */
export function useCompactMode(
  containerRef: React.RefObject<HTMLElement | null>,
  tabCount: number,
): boolean {
  const [compact, setCompact] = useState(false);
  const fullWidthRef = useRef(0);

  // Reset when the tab count changes so additions/removals re-measure cleanly.
  // Must be useLayoutEffect (not useEffect) so it runs in the same phase as the
  // measure effect below and BEFORE paint — otherwise the reset to non-compact
  // overrides the measure effect's setCompact(true) and produces a label flash.
  useLayoutEffect(() => {
    setCompact(false);
    fullWidthRef.current = 0;
  }, [tabCount]);

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const measure = () => {
      const clientW = el.clientWidth;
      const scrollW = el.scrollWidth;
      setCompact((prev) => {
        if (!prev) {
          if (scrollW > clientW + 2) {
            fullWidthRef.current = scrollW;
            return true;
          }
          return prev;
        }
        // Add a 16px gap to the recovery threshold so we don't oscillate at
        // the exact width where the labels stop fitting.
        if (clientW >= fullWidthRef.current + 16) {
          fullWidthRef.current = 0;
          return false;
        }
        return prev;
      });
    };

    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [containerRef, tabCount]);

  return compact;
}
