/**
 * Loading overlay for the 3D memory graph.
 *
 * Shows a smoothly-tumbling wireframe cube surrounded by drifting code-glyph
 * particles, a phase label, and a progress bar. The phase label is driven by
 * upstream signals — fetch state, canvas mount, engine warmup, engine
 * cooldown, camera framing — so the user gets concrete feedback about what's
 * happening rather than an opaque spinner.
 *
 * Code particles are seeded at module load (stable per session) so each
 * glyph keeps a unique trajectory + delay; the seeding lives in a const
 * array rather than `Math.random()` calls inside JSX so a re-render of the
 * overlay doesn't restart every animation.
 */
import classes from "./MemoryGraphView.module.css";

interface ParticleSpec {
  glyph: string;
  /** Percent across the stage's horizontal axis (0–100). */
  leftPct: number;
  /** Animation delay in seconds. */
  delay: number;
  /** Animation duration in seconds. */
  duration: number;
}

/** Twelve glyphs that read as "code" without being noisy. Mix of binary,
 *  brackets, arrows, and a few exotic chars to keep the cloud visually
 *  varied without leaning on any one symbol type. */
const PARTICLES: ParticleSpec[] = [
  { glyph: "0",  leftPct: 8,   delay: 0.0,  duration: 4.0 },
  { glyph: "1",  leftPct: 92,  delay: 0.6,  duration: 4.4 },
  { glyph: "{}", leftPct: 22,  delay: 1.2,  duration: 4.2 },
  { glyph: "[]", leftPct: 78,  delay: 1.8,  duration: 4.6 },
  { glyph: "<>", leftPct: 14,  delay: 2.4,  duration: 4.1 },
  { glyph: "λ",  leftPct: 88,  delay: 3.0,  duration: 4.5 },
  { glyph: "=>", leftPct: 34,  delay: 0.4,  duration: 4.3 },
  { glyph: "0x", leftPct: 66,  delay: 1.0,  duration: 4.7 },
  { glyph: "//", leftPct: 4,   delay: 2.0,  duration: 4.2 },
  { glyph: "/>", leftPct: 96,  delay: 2.8,  duration: 4.4 },
  { glyph: "01", leftPct: 44,  delay: 1.6,  duration: 4.5 },
  { glyph: "10", leftPct: 56,  delay: 3.2,  duration: 4.3 },
];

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
        {/* Code-particle cloud — sits behind the cube but inside the stage
         *  so its bounds are local to the cube area. Each glyph drifts
         *  upward with a sinuous sway, fading in at the bottom and out at
         *  the top, on its own delay/duration. */}
        <div className={classes.loadingParticles} aria-hidden="true">
          {PARTICLES.map((p, i) => (
            <span
              key={i}
              className={classes.loadingParticle}
              style={{
                left: `${p.leftPct}%`,
                animationDelay: `${p.delay}s`,
                animationDuration: `${p.duration}s`,
              }}
            >
              {p.glyph}
            </span>
          ))}
        </div>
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
