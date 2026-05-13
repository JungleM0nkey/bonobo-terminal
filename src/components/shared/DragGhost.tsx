import { type ReactNode } from "react";
import { createPortal } from "react-dom";

import classes from "./DragGhost.module.css";

export interface DragGhostPointer {
  /** Live pointer x in viewport coordinates. */
  x: number;
  /** Live pointer y in viewport coordinates. */
  y: number;
  /** Distance from the original grip-handle's top-left to the cursor at
   *  pointerdown. Used to anchor the ghost so the same grip-relative point
   *  remains under the cursor while dragging. */
  offsetX: number;
  offsetY: number;
}

interface DragGhostPortalProps {
  pointer: DragGhostPointer | null;
  children: ReactNode;
}

/** Portals a `position: fixed`, pointer-events-none element to `document.body`
 *  that follows the cursor with the grip-relative offset preserved. */
export function DragGhostPortal({ pointer, children }: DragGhostPortalProps) {
  if (!pointer) return null;
  const x = pointer.x - pointer.offsetX;
  const y = pointer.y - pointer.offsetY;
  return createPortal(
    <div
      className={classes.ghost}
      style={{ transform: `translate3d(${x}px, ${y}px, 0)` }}
      aria-hidden="true"
    >
      {children}
    </div>,
    document.body,
  );
}

interface DragGhostPillProps {
  label: string;
  icon?: ReactNode;
}

/** Compact chip used inside `<DragGhostPortal>` — small rounded pill with an
 *  optional leading icon, a soft drop-shadow, and a subtle tilt so it reads
 *  as "picked up". */
export function DragGhostPill({ label, icon }: DragGhostPillProps) {
  return (
    <div className={classes.pill}>
      {icon ? <span className={classes.icon}>{icon}</span> : null}
      <span className={classes.label}>{label}</span>
    </div>
  );
}
