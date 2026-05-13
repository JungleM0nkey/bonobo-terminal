import { useCallback, useRef, useState } from "react";
import classes from "./SidebarResizeHandle.module.css";

interface Props {
  /** Current width — drives the column's CSS `--sidebar-width`. The
   *  handle reads it as the drag origin. */
  width: number;
  /** Persist the new width. The store clamps + saves; this component
   *  only emits clamped deltas. */
  onWidthChange: (px: number) => void;
  /** Constraints in px. */
  min?: number;
  max?: number;
  /** A11y label that mentions which sidebar (Browse / Installed / Remote). */
  ariaLabel: string;
}

/**
 * Thin 6px ew-resize strip anchored to the right edge of the Models-page
 * filter sidebar. Replaces the legacy `<SidebarCollapseHandle>` — the
 * sidebar can now be dragged to any width between `min` and `max` rather
 * than only folded to a 22px rail. Persists via the host's `onWidthChange`
 * callback (typically wired into `uiStore.setModelsFilterSidebarWidth`).
 */
export function SidebarResizeHandle({
  width,
  onWidthChange,
  min = 180,
  max = 480,
  ariaLabel,
}: Props) {
  const [dragging, setDragging] = useState(false);
  const dragOriginRef = useRef<{ startX: number; startW: number } | null>(null);

  const onPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    (e.target as Element).setPointerCapture?.(e.pointerId);
    dragOriginRef.current = { startX: e.clientX, startW: width };
    setDragging(true);
  }, [width]);

  const onPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!dragging || !dragOriginRef.current) return;
      const dx = e.clientX - dragOriginRef.current.startX;
      const next = Math.max(min, Math.min(max, dragOriginRef.current.startW + dx));
      onWidthChange(Math.round(next));
    },
    [dragging, min, max, onWidthChange],
  );

  const onPointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    (e.target as Element).releasePointerCapture?.(e.pointerId);
    dragOriginRef.current = null;
    setDragging(false);
  }, []);

  return (
    <div
      className={classes.handle}
      data-dragging={dragging || undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize ${ariaLabel}`}
      aria-valuenow={width}
      aria-valuemin={min}
      aria-valuemax={max}
    />
  );
}
