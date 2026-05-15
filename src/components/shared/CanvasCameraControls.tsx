/**
 * Shared camera toolbar for graph canvases.
 *
 * Renders a vertical stack of icon buttons. Used by both the 3D Memory Graph
 * and the 2D System Map so the two views share a single visual style. Callers
 * wire the buttons to whatever underlying camera API they use (React Flow's
 * `useReactFlow`, ForceGraph3D's `cameraPosition`, etc.).
 *
 * Optional buttons (`onCenterOnSeed`, `onToggleExpand`) are 3D-only today —
 * they're skipped when the consumer doesn't pass a handler so the 2D map
 * keeps its existing 4-button layout.
 */
import {
  IconPlus,
  IconMinus,
  IconMaximize,
  IconHome,
  IconArrowsMaximize,
  IconArrowsMinimize,
  IconCrosshair,
} from "@tabler/icons-react";
import classes from "./CanvasCameraControls.module.css";

interface CanvasCameraControlsProps {
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFitView: () => void;
  /** Legacy single-mode reset (2D map). Tooltip configurable via `resetTitle`.
   *  Omit when the consumer provides `onCenterOnSeed` instead. */
  onReset?: () => void;
  /** Tooltip + aria-label for the reset button. Defaults to "Reset view". */
  resetTitle?: string;
  /** Center camera on the seed/origin node — distinct from `onFitView`.
   *  Used by the 3D Memory Graph to replace its previous dual-mode reset. */
  onCenterOnSeed?: () => void;
  /** Toggle the canvas's full-viewport mode (collapses the sibling panel
   *  via `useUIStore.chatPanelCollapsed`). Visible when set. */
  onToggleExpand?: () => void;
  /** When `onToggleExpand` is set, drives the icon (in/out) + tooltip. */
  expanded?: boolean;
  /** Toolbar corner. Default `"bottom-left"` matches the existing
   *  KnowledgeMap placement; the 3D viewer overrides to `"top-right"` so
   *  the bottom-left corner can host MemoryStatsOverlay without collision. */
  position?: "bottom-left" | "top-right";
}

export function CanvasCameraControls({
  onZoomIn,
  onZoomOut,
  onFitView,
  onReset,
  resetTitle = "Reset view",
  onCenterOnSeed,
  onToggleExpand,
  expanded = false,
  position = "bottom-left",
}: CanvasCameraControlsProps) {
  return (
    <div
      className={classes.bar}
      data-position={position}
      role="toolbar"
      aria-label="Camera controls"
    >
      <button
        type="button"
        className={classes.btn}
        onClick={onZoomIn}
        title="Zoom in"
        aria-label="Zoom in"
      >
        <IconPlus size={12} stroke={1.5} />
      </button>
      <button
        type="button"
        className={classes.btn}
        onClick={onZoomOut}
        title="Zoom out"
        aria-label="Zoom out"
      >
        <IconMinus size={12} stroke={1.5} />
      </button>
      <button
        type="button"
        className={classes.btn}
        onClick={onFitView}
        title="Fit all nodes"
        aria-label="Fit all nodes"
      >
        <IconMaximize size={12} stroke={1.5} />
      </button>
      {onCenterOnSeed && (
        <button
          type="button"
          className={classes.btn}
          onClick={onCenterOnSeed}
          title="Center on prompt"
          aria-label="Center on prompt"
        >
          <IconCrosshair size={12} stroke={1.5} />
        </button>
      )}
      {onReset && (
        <button
          type="button"
          className={classes.btn}
          onClick={onReset}
          title={resetTitle}
          aria-label={resetTitle}
        >
          <IconHome size={12} stroke={1.5} />
        </button>
      )}
      {onToggleExpand && (
        <button
          type="button"
          className={classes.btn}
          onClick={onToggleExpand}
          title={expanded ? "Restore split layout" : "Expand to full width"}
          aria-label={expanded ? "Restore split layout" : "Expand to full width"}
          aria-pressed={expanded}
        >
          {expanded ? (
            <IconArrowsMinimize size={12} stroke={1.5} />
          ) : (
            <IconArrowsMaximize size={12} stroke={1.5} />
          )}
        </button>
      )}
    </div>
  );
}
