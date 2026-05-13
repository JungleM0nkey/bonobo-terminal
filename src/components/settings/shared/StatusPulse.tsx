import classes from "./StatusPulse.module.css";

/**
 * Connection status indicator dot. Five states share one component so future
 * settings panels (Remote providers, KB, Agents, SSH, Profiles) can stop
 * copy-pasting the same six CSS rules and start importing this primitive.
 */
export type PulseStatus =
  /** Green dim halo — provider reachable, no active model on it. */
  | "connected"
  /** Green strong glow — connected AND currently the active provider. */
  | "active"
  /** Amber strong glow — active provider's transport is unreachable. */
  | "active-offline"
  /** Gray — offline / unreachable. */
  | "offline"
  /** Gray — initial state before the first probe lands. */
  | "unknown"
  /** Red — explicit failure (probe error / config invalid). */
  | "error";

interface StatusPulseProps {
  status: PulseStatus;
  className?: string;
  title?: string;
}

export function StatusPulse({ status, className, title }: StatusPulseProps) {
  return (
    <span
      className={[classes.pulse, className].filter(Boolean).join(" ")}
      data-status={status}
      title={title}
      aria-label={`Status: ${status}`}
    />
  );
}
