/**
 * Loading overlay for the 3D memory graph.
 *
 * Shows a wireframe cube being "rendered" (CSS-3D rotation with edges fading
 * in sequentially) plus a phase label and a progress bar. The phase label is
 * driven by upstream signals — fetch state, canvas mount, engine warmup,
 * engine cooldown, camera framing — so the user gets concrete feedback about
 * what's happening rather than an opaque spinner.
 */
import classes from "./MemoryGraphView.module.css";

export type LoadingPhase =
  | "init"
  | "fetching"
  | "mounting"
  | "warmup"
  | "rendering"
  | "framing";

interface PhaseSpec {
  label: string;
  /** 0–100, fed to the progress bar fill width. */
  progress: number;
}

const PHASES: Record<LoadingPhase, PhaseSpec> = {
  init: { label: "Initializing 3D engine", progress: 8 },
  fetching: { label: "Loading conversation memory", progress: 25 },
  mounting: { label: "Mounting WebGL canvas", progress: 45 },
  warmup: { label: "Computing node positions", progress: 65 },
  rendering: { label: "Rendering scene", progress: 82 },
  framing: { label: "Framing camera", progress: 95 },
};

interface MemoryGraphLoadingOverlayProps {
  phase: LoadingPhase;
}

export function MemoryGraphLoadingOverlay({ phase }: MemoryGraphLoadingOverlayProps) {
  const spec = PHASES[phase];
  return (
    <div className={classes.loadingOverlay} aria-live="polite" aria-busy="true">
      <div className={classes.loadingCubeStage}>
        <div className={classes.loadingCube}>
          <span className={`${classes.cubeFace} ${classes.cubeFaceFront}`} />
          <span className={`${classes.cubeFace} ${classes.cubeFaceBack}`} />
          <span className={`${classes.cubeFace} ${classes.cubeFaceLeft}`} />
          <span className={`${classes.cubeFace} ${classes.cubeFaceRight}`} />
          <span className={`${classes.cubeFace} ${classes.cubeFaceTop}`} />
          <span className={`${classes.cubeFace} ${classes.cubeFaceBottom}`} />
        </div>
      </div>
      <div className={classes.loadingPhaseLabel}>{spec.label}</div>
      <div className={classes.loadingProgressTrack}>
        <div
          className={classes.loadingProgressFill}
          style={{ width: `${spec.progress}%` }}
        />
      </div>
    </div>
  );
}
