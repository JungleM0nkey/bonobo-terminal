import type { ReactNode } from "react";
import { Tooltip } from "@bonobo/ui";
import classes from "./StatusBar.module.css";

interface StatusPillProps {
  // One of the status colors defined in StatusBar.module.css
  // (green/teal/gray/blue/violet/cyan/orange/grape/yellow/red).
  color: string;
  children: ReactNode;
  // Tooltip label must be a string — matches Tooltip's `label` prop type
  // and all current StatusPill consumers (templated strings).
  tooltip?: string;
}

export function StatusPill({ color, children, tooltip }: StatusPillProps) {
  const pill = (
    <span className={classes.tag}>
      <span className={classes.dot} data-color={color} />
      {children}
    </span>
  );
  return tooltip ? <Tooltip label={tooltip} withArrow>{pill}</Tooltip> : pill;
}
