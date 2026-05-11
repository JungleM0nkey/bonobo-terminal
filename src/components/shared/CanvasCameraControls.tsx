/**
 * Shared bottom-left camera toolbar for graph canvases.
 *
 * Renders a vertical stack of four icon buttons: Zoom In, Zoom Out, Fit View,
 * Reset. Used by both the 3D Memory Graph and the 2D System Map so the two
 * views share a single visual style. Callers wire the buttons to whatever
 * underlying camera API they use (React Flow's `useReactFlow`, ForceGraph3D's
 * `cameraPosition`, etc.).
 */
import { IconPlus, IconMinus, IconMaximize, IconHome } from "@tabler/icons-react";
import classes from "./CanvasCameraControls.module.css";

interface CanvasCameraControlsProps {
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFitView: () => void;
  onReset: () => void;
  /** Tooltip + aria-label for the reset button. Defaults to "Reset view".
   *  Callers can specialize (e.g. "Reset to original prompt"). */
  resetTitle?: string;
}

export function CanvasCameraControls({
  onZoomIn,
  onZoomOut,
  onFitView,
  onReset,
  resetTitle = "Reset view",
}: CanvasCameraControlsProps) {
  return (
    <div className={classes.bar} role="toolbar" aria-label="Camera controls">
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
        title="Fit view"
        aria-label="Fit view"
      >
        <IconMaximize size={12} stroke={1.5} />
      </button>
      <button
        type="button"
        className={classes.btn}
        onClick={onReset}
        title={resetTitle}
        aria-label={resetTitle}
      >
        <IconHome size={12} stroke={1.5} />
      </button>
    </div>
  );
}
