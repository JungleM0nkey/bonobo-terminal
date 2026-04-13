import type { ReactNode } from "react";
import classes from "./SplitPaneShell.module.css";

export interface SplitPaneShellProps {
  sidebar: ReactNode;
  children: ReactNode;
  mainClassName?: string;
}

export function SplitPaneShell({ sidebar, children, mainClassName }: SplitPaneShellProps) {
  return (
    <div className={classes.root}>
      <aside className={classes.sidebar}>{sidebar}</aside>
      <main className={[classes.main, mainClassName].filter(Boolean).join(" ")}>{children}</main>
    </div>
  );
}
