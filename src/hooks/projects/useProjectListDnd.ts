/**
 * Hand-rolled drag-and-drop for vertical lists of items keyed by `id`.
 *
 * Lifted from `ProjectsView.tsx` so the component shed ~80 LOC of pointer-event
 * plumbing. Behavior parity: pointer down on the grip arms the drag; threshold
 * of 4px (in either axis) before a reorder is committed; Pointer Events only
 * (no DataTransfer), so it works inside scroll containers and modals without
 * browser-default drag artifacts. `Escape` aborts in-flight drag.
 *
 * Drop target is computed by hit-testing rows tagged with `data-drop-key={id}`
 * inside the container element this hook owns (`containerRef`).
 */

import { useCallback, useEffect, useRef, useState } from "react";

export interface DragState {
  draggingId: string;
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
  /** Cursor position relative to the grip handle at pointerdown. Lets a
   *  `<DragGhostPortal>` stay anchored to the grip while the row floats. */
  offsetX: number;
  offsetY: number;
  /** True once the pointer has moved past the 4px activation threshold.
   *  Gates ghost rendering so a stationary click doesn't flash a preview. */
  activated: boolean;
}

export interface UseProjectListDndArgs<T extends { id: string }> {
  items: T[];
  onReorder: (orderedIds: string[]) => void | Promise<void>;
  onError?: () => void;
}

export interface UseProjectListDndResult {
  containerRef: React.MutableRefObject<HTMLDivElement | null>;
  dragState: DragState | null;
  dropTargetId: string | null;
  getGripProps: (id: string) => {
    onPointerDown: (e: React.PointerEvent) => void;
  };
  getItemProps: (id: string) => {
    "data-drop-key": string;
  };
}

// ---------------------------------------------------------------------------
// Pure helpers (unit-tested in __tests__/useProjectListDnd.test.ts)
// ---------------------------------------------------------------------------

/**
 * Move `draggingId` to the slot currently held by `dropTargetId`.
 * Returns the new ordering, or `null` if either id is missing / they
 * resolve to the same index.
 *
 * Math matches the original ProjectsView implementation: after removing
 * the dragged id, the insertion index is one less than the drop target
 * if the drop is below the original position.
 */
export function reorderIds(
  ids: string[],
  draggingId: string,
  dropTargetId: string,
): string[] | null {
  const dragIdx = ids.indexOf(draggingId);
  const dropIdx = ids.indexOf(dropTargetId);
  if (dragIdx === -1 || dropIdx === -1 || dragIdx === dropIdx) return null;

  const next = ids.slice();
  next.splice(dragIdx, 1);
  const insertIdx = dropIdx > dragIdx ? dropIdx - 1 : dropIdx;
  next.splice(insertIdx, 0, draggingId);
  return next;
}

/** Drag is "real" only after the pointer crosses 4px in either axis. */
export function shouldCommitDrag(
  start: { x: number; y: number },
  end: { x: number; y: number },
): boolean {
  return Math.abs(end.x - start.x) >= 4 || Math.abs(end.y - start.y) >= 4;
}

// ---------------------------------------------------------------------------
// React hook
// ---------------------------------------------------------------------------

export function useProjectListDnd<T extends { id: string }>(
  args: UseProjectListDndArgs<T>,
): UseProjectListDndResult {
  const { items, onReorder, onError } = args;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);

  const computeDropTarget = useCallback((pointerY: number): string | null => {
    const container = containerRef.current;
    if (!container) return null;
    const rows = container.querySelectorAll<HTMLElement>("[data-drop-key]");
    for (const row of rows) {
      const rect = row.getBoundingClientRect();
      if (pointerY >= rect.top && pointerY <= rect.bottom) {
        return row.dataset.dropKey ?? null;
      }
    }
    return null;
  }, []);

  const getGripProps = useCallback((id: string) => ({
    onPointerDown: (e: React.PointerEvent) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
      setDragState({
        draggingId: id,
        startX: e.clientX,
        startY: e.clientY,
        currentX: e.clientX,
        currentY: e.clientY,
        offsetX: e.clientX - rect.left,
        offsetY: e.clientY - rect.top,
        activated: false,
      });
      setDropTargetId(null);
    },
  }), []);

  const getItemProps = useCallback((id: string) => ({
    "data-drop-key": id,
  }), []);

  useEffect(() => {
    if (!dragState) return;

    const onMove = (e: PointerEvent) => {
      setDragState((prev) => {
        if (!prev) return null;
        const activated =
          prev.activated ||
          shouldCommitDrag(
            { x: prev.startX, y: prev.startY },
            { x: e.clientX, y: e.clientY },
          );
        return {
          ...prev,
          currentX: e.clientX,
          currentY: e.clientY,
          activated,
        };
      });
      setDropTargetId(computeDropTarget(e.clientY) ?? null);
    };

    const onUp = async (e: PointerEvent) => {
      const committed = shouldCommitDrag(
        { x: dragState.startX, y: dragState.startY },
        { x: e.clientX, y: e.clientY },
      );
      const currentDropTarget = dropTargetId;
      setDragState(null);
      setDropTargetId(null);

      if (!committed) return;
      if (!currentDropTarget || currentDropTarget === dragState.draggingId) return;

      const nextOrder = reorderIds(
        items.map((it) => it.id),
        dragState.draggingId,
        currentDropTarget,
      );
      if (!nextOrder) return;

      try {
        await onReorder(nextOrder);
      } catch {
        onError?.();
      }
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setDragState(null);
        setDropTargetId(null);
      }
    };

    document.addEventListener("pointermove", onMove);
    document.addEventListener("pointerup", onUp);
    document.addEventListener("pointercancel", onUp);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerup", onUp);
      document.removeEventListener("pointercancel", onUp);
      document.removeEventListener("keydown", onKey);
    };
  }, [dragState, dropTargetId, items, onReorder, onError, computeDropTarget]);

  return {
    containerRef,
    dragState,
    dropTargetId,
    getGripProps,
    getItemProps,
  };
}
