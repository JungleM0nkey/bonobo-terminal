import {
  TERMINAL_THEMES as LIB_THEMES,
  findTerminalTheme as libFindTerminalTheme,
} from "@bonobo/ui";
import type { TerminalTheme } from "@bonobo/ui";

// Local themes. Extending the @bonobo/ui registry from the host avoids a
// library release for app-specific palettes. Both variants share the same
// slate-900 background so the wrapped terminal feels cohesive with the
// app chrome; they differ only in ANSI saturation.
const LOCAL_THEMES: TerminalTheme[] = [
  {
    id: "bonobo",
    label: "Bonobo",
    theme: {
      background: "#0f172a",
      foreground: "#e2e8f0",
      cursor: "#67e8f9",
      cursorAccent: "#0f172a",
      selectionBackground: "#1e293b",
      selectionForeground: "#e2e8f0",
      black: "#1e293b",
      red: "#ef4444",
      green: "#22c55e",
      yellow: "#eab308",
      blue: "#3b82f6",
      magenta: "#a855f7",
      cyan: "#06b6d4",
      white: "#cbd5e1",
      brightBlack: "#475569",
      brightRed: "#f87171",
      brightGreen: "#4ade80",
      brightYellow: "#facc15",
      brightBlue: "#60a5fa",
      brightMagenta: "#c084fc",
      brightCyan: "#22d3ee",
      brightWhite: "#f1f5f9",
    },
  },
  {
    id: "bonobo-bold",
    label: "Bonobo Bold",
    theme: {
      background: "#0f172a",
      foreground: "#f1f5f9",
      cursor: "#06b6d4",
      cursorAccent: "#0f172a",
      selectionBackground: "#1e293b",
      selectionForeground: "#f1f5f9",
      black: "#334155",
      red: "#f43f5e",
      green: "#10b981",
      yellow: "#f59e0b",
      blue: "#60a5fa",
      magenta: "#c084fc",
      cyan: "#22d3ee",
      white: "#e2e8f0",
      brightBlack: "#64748b",
      brightRed: "#fb7185",
      brightGreen: "#34d399",
      brightYellow: "#fbbf24",
      brightBlue: "#93c5fd",
      brightMagenta: "#d8b4fe",
      brightCyan: "#67e8f9",
      brightWhite: "#ffffff",
    },
  },
];

/**
 * Default terminal theme id. Nord is a balanced, well-tested cool palette
 * that blends with the app's slate chrome — picked over `default` (generic
 * dark teal) and `gruvbox` (warm orange/yellow that fights the UI).
 */
export const DEFAULT_THEME_ID = "nord";

/** Local + library themes merged. Local entries appear first so the picker
 *  surfaces the app-native options before community presets. */
export const TERMINAL_THEMES: TerminalTheme[] = [...LOCAL_THEMES, ...LIB_THEMES];

/** Resolve a theme id to its definition. Falls back through local then lib;
 *  the lib's `findTerminalTheme` returns the `default` theme on miss. */
export function findTerminalTheme(id: string): TerminalTheme {
  const local = LOCAL_THEMES.find((t) => t.id === id);
  return local ?? libFindTerminalTheme(id);
}

export type { TerminalTheme };
