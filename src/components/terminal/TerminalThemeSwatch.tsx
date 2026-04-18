import type { TerminalTheme } from "./terminalThemes";
import classes from "./TerminalThemeSwatch.module.css";

const SWATCH_KEYS = [
  "background",
  "black",
  "red",
  "green",
  "yellow",
  "blue",
  "magenta",
  "cyan",
  "white",
] as const;

interface TerminalThemeSwatchProps {
  theme: TerminalTheme["theme"];
  /** Edge length of each swatch in px. Default 10. */
  size?: number;
}

export function TerminalThemeSwatch({ theme, size = 10 }: TerminalThemeSwatchProps) {
  return (
    <span className={classes.strip} aria-hidden="true">
      {SWATCH_KEYS.map((key) => (
        <span
          key={key}
          className={classes.swatch}
          style={{ width: size, height: size, background: theme[key] ?? "transparent" }}
        />
      ))}
    </span>
  );
}
