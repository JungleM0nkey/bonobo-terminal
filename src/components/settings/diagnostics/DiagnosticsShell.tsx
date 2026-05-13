/**
 * DiagnosticsShell — full-height passthrough for the Settings → Diagnostics tab.
 *
 * The rail already labels the tab; a second title strip just stole pixels
 * from the log stream. Now the shell is a flex column that fills the
 * drawer's content track so each panel inside can claim the full viewport
 * height (`flex: 1; min-height: 0;`). Future panels (events ring, traces)
 * drop in as additional children and split the height between them.
 */
import type { ReactNode } from "react";
import classes from "./DiagnosticsShell.module.css";

interface DiagnosticsShellProps {
  children: ReactNode;
}

export function DiagnosticsShell({ children }: DiagnosticsShellProps) {
  return <div className={classes.shell}>{children}</div>;
}
