import { useCallback, useEffect, useRef, useState } from "react";

import type { DragGhostPointer } from "../DragGhost";

const DRAG_ACTIVATION_PX = 4;

interface DragState {
  draggingId: string;
  startY: number;
  /** Distance from the grip handle's top-left to the cursor at pointerdown.
   *  Lets a drag-ghost portal stay anchored to the grip while the card moves. */
  offsetX: number;
  offsetY: number;
}

export interface UseVerticalCardDragOptions {
  ids: string[];
  onReorder: (ids: string[]) => void;
  containerRef: React.RefObject<HTMLElement | null>;
  /** DOM attribute used to look up drop targets — defaults to `data-card-id`. */
  dataAttr?: string;
}

export interface UseVerticalCardDragReturn {
  draggingId: string | null;
  dropTargetId: string | null;
  dropSide: "top" | "bottom" | null;
  /** Live pointer position + grip-anchor offset. `null` when no drag is
   *  active or the activation threshold has not been crossed yet. Consumers
   *  feed this into `<DragGhostPortal>` to render a floating preview. */
  pointer: DragGhostPointer | null;
  /** Bind to a grip-handle element. Drag is handle-only — clicks on the card
   *  body are unaffected so primary actions (activate, open detail) keep
   *  working. */
  onHandlePointerDown: (e: React.PointerEvent, id: string) => void;
}

/**
 * Pointer Events drag-to-reorder for vertical card stacks. Uses the same
 * deferred-capture pattern as `useTabBarDrag` (4px threshold) but resolves
 * drop targets by Y midpoint so cards reorder up/down. Drag activates only
 * from a designated grip handle so the card body stays fully clickable.
 */
export function useVerticalCardDrag({
  ids,
  onReorder,
  containerRef,
  dataAttr = "data-card-id",
}: UseVerticalCardDragOptions): UseVerticalCardDragReturn {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [dropSide, setDropSide] = useState<"top" | "bottom" | null>(null);
  const [pointer, setPointer] = useState<DragGhostPointer | null>(null);

  const dragStateRef = useRef<DragState | null>(null);
  const dropTargetRef = useRef<{ id: string | null; side: "top" | "bottom" | null }>({
    id: null,
    side: null,
  });
  const idsRef = useRef(ids);
  const onReorderRef = useRef(onReorder);
  idsRef.current = ids;
  onReorderRef.current = onReorder;

  const pendingCaptureRef = useRef<{ el: HTMLElement; pointerId: number } | null>(null);

  const onHandlePointerDown = useCallback((e: React.PointerEvent, id: string) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const handle = e.currentTarget as HTMLElement;
    const rect = handle.getBoundingClientRect();
    pendingCaptureRef.current = {
      el: handle,
      pointerId: e.pointerId,
    };
    dragStateRef.current = {
      draggingId: id,
      startY: e.clientY,
      offsetX: e.clientX - rect.left,
      offsetY: e.clientY - rect.top,
    };
    setDraggingId(id);
    dropTargetRef.current = { id: null, side: null };
    setDropTargetId(null);
    setDropSide(null);
    setPointer(null);
  }, []);

  useEffect(() => {
    const computeDropTarget = (
      pointerY: number,
    ): { targetId: string; side: "top" | "bottom" } | null => {
      const container = containerRef.current;
      const drag = dragStateRef.current;
      if (!container || !drag) return null;
      const cards = container.querySelectorAll<HTMLElement>(`[${dataAttr}]`);
      for (const card of cards) {
        const id = card.getAttribute(dataAttr);
        if (!id || id === drag.draggingId) continue;
        const rect = card.getBoundingClientRect();
        if (pointerY >= rect.top && pointerY <= rect.bottom) {
          const midY = rect.top + rect.height / 2;
          return { targetId: id, side: pointerY < midY ? "top" : "bottom" };
        }
      }
      return null;
    };

    const onMove = (e: PointerEvent) => {
      const drag = dragStateRef.current;
      if (!drag) return;
      const dy = e.clientY - drag.startY;
      if (
        pendingCaptureRef.current &&
        Math.abs(dy) > DRAG_ACTIVATION_PX
      ) {
        try {
          pendingCaptureRef.current.el.setPointerCapture(pendingCaptureRef.current.pointerId);
        } catch {
          /* pointer may have been released before threshold reached */
        }
        pendingCaptureRef.current = null;
      }
      const drop = computeDropTarget(e.clientY);
      const next = drop ? { id: drop.targetId, side: drop.side } : { id: null, side: null };
      if (next.id !== dropTargetRef.current.id || next.side !== dropTargetRef.current.side) {
        dropTargetRef.current = next;
        setDropTargetId(next.id);
        setDropSide(next.side);
      }
      // Publish pointer only after the 4px activation threshold so a stray
      // click that never moves doesn't flash the ghost.
      if (!pendingCaptureRef.current) {
        setPointer({
          x: e.clientX,
          y: e.clientY,
          offsetX: drag.offsetX,
          offsetY: drag.offsetY,
        });
      }
    };

    const onUp = () => {
      const drag = dragStateRef.current;
      pendingCaptureRef.current = null;
      if (!drag) return;
      const drop = dropTargetRef.current;
      if (drop.id && drop.side) {
        const currentIds = idsRef.current;
        const dragIdx = currentIds.indexOf(drag.draggingId);
        const dropIdx = currentIds.indexOf(drop.id);
        if (dragIdx !== -1 && dropIdx !== -1 && dragIdx !== dropIdx) {
          const next = [...currentIds];
          next.splice(dragIdx, 1);
          const insertIdx = drop.side === "top" ? dropIdx : dropIdx + 1;
          const adjustedIdx = insertIdx > dragIdx ? insertIdx - 1 : insertIdx;
          next.splice(adjustedIdx, 0, drag.draggingId);
          onReorderRef.current(next);
        }
      }
      dragStateRef.current = null;
      dropTargetRef.current = { id: null, side: null };
      setDraggingId(null);
      setDropTargetId(null);
      setDropSide(null);
      setPointer(null);
    };

    document.addEventListener("pointermove", onMove);
    document.addEventListener("pointerup", onUp);
    document.addEventListener("pointercancel", onUp);
    return () => {
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerup", onUp);
      document.removeEventListener("pointercancel", onUp);
    };
  }, [containerRef, dataAttr]);

  return { draggingId, dropTargetId, dropSide, pointer, onHandlePointerDown };
}

/** Stable ordering helper: returns persisted IDs first (in saved order),
 *  followed by any IDs from `all` not yet in the saved set. New presets
 *  added since last reorder appear at the bottom. */
export function mergeOrder(stored: string[], all: string[]): string[] {
  const allSet = new Set(all);
  const result: string[] = [];
  const seen = new Set<string>();
  for (const id of stored) {
    if (allSet.has(id) && !seen.has(id)) {
      result.push(id);
      seen.add(id);
    }
  }
  for (const id of all) {
    if (!seen.has(id)) {
      result.push(id);
      seen.add(id);
    }
  }
  return result;
}
