import { Tooltip } from "@bonobo/ui";
import { useVram } from "../../../hooks/models/useVram";
import classes from "./StatusBar.module.css";

export function VramIndicator() {
  const vram = useVram();
  if (!vram) return null;
  const ratio = vram.usedMB / vram.totalMB;
  const level = ratio > 0.9 ? "critical" : ratio > 0.7 ? "warn" : "ok";
  const pct = Math.round(ratio * 100);
  return (
    <Tooltip
      label={`GPU VRAM: ${(vram.usedMB / 1024).toFixed(1)} / ${(vram.totalMB / 1024).toFixed(1)} GB (${pct}%)`}
      withArrow
    >
      <span className={classes.tag}>
        <span className={classes.vramBar}>
          <span
            className={classes.vramFill}
            data-level={level}
            style={{ width: `${pct}%` }}
          />
        </span>
        {(vram.usedMB / 1024).toFixed(1)}/{(vram.totalMB / 1024).toFixed(0)}G
      </span>
    </Tooltip>
  );
}
