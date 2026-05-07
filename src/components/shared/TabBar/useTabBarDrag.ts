import { useCallback, useEffect, useRef, useState } from "react";

/** Pixel threshold before pointer movement is considered a drag (vs. a click). */
const DRAG_ACTIVATION_PX = 4;

interface DragState {
  draggingId: string;
  startX: number;
  startY: number;
}

export interface UseTabBarDragOptions {
  /** Currently rendered tab IDs in display order. */
  ids: string[];
  /** Called with the new ordered ID list after a successful drop. */
  onReorder: (ids: string[]) => void;
  /** Called for plain (non-drag) clicks so the bar can activate the tab. */
  onActivate: (id: string) => void;
  /** Ref to the scroll container that holds the tab wrappers. */
  containerRef: React.RefObject<HTMLDivElement | null>;
}

export interface UseTabBarDragReturn {
  draggingId: string | null;
  dropTargetId: string | null;
  dropSide: "left" | "right" | null;
  onTabPointerDown: (e: React.PointerEvent, id: string) => void;
}

/**
 * Pointer Events drag-to-reorder for tab strips. Mirrors ChatTabBar's custom
 * implementation: deferred pointer capture (so simple clicks still fire), midpoint
 * drop detection, drop indicator side via [data-tab-id] attribute lookup.
 *
 * Tear-off / floating-window behavior is intentionally absent — that's
 * conversation-specific and stays in ChatTabBar.
 */
export function useTabBarDrag({
  ids,
  onReorder,
  onActivate,
  containerRef,
}: UseTabBarDragOptions): UseTabBarDragReturn {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [dropSide, setDropSide] = useState<"left" | "right" | null>(null);

  // Live drag data is stored in refs so the global pointer-listener effect can
  // remain mounted-once. Storing dragState/dropTarget/etc in React state would
  // cause every pointermove to re-run the effect (tear down + re-add document
  // listeners), opening a window where pointer events are silently dropped.
  const dragStateRef = useRef<DragState | null>(null);
  const dropTargetRef = useRef<{ id: string | null; side: "left" | "right" | null }>({
    id: null,
    side: null,
  });
  // Latest props (refs) for use inside the mounted-once effect.
  const idsRef = useRef(ids);
  const onReorderRef = useRef(onReorder);
  const onActivateRef = useRef(onActivate);
  idsRef.current = ids;
  onReorderRef.current = onReorder;
  onActivateRef.current = onActivate;

  // Holds the wrapper element + pointer ID for deferred capture. Capture is
  // activated only after movement > DRAG_ACTIVATION_PX so simple clicks fall
  // through to the tab button.
  const pendingCaptureRef = useRef<{ el: HTMLElement; pointerId: number } | null>(null);

  const onTabPointerDown = useCallback((e: React.PointerEvent, id: string) => {
    if (e.button !== 0) return;
    pendingCaptureRef.current = {
      el: e.currentTarget as HTMLElement,
      pointerId: e.pointerId,
    };
    dragStateRef.current = { draggingId: id, startX: e.clientX, startY: e.clientY };
    setDraggingId(id);
    dropTargetRef.current = { id: null, side: null };
    setDropTargetId(null);
    setDropSide(null);
  }, []);

  useEffect(() => {
    const computeDropTarget = (
      pointerX: number,
    ): { targetId: string; side: "left" | "right" } | null => {
      const container = containerRef.current;
      const drag = dragStateRef.current;
      if (!container || !drag) return null;
      const tabEls = container.querySelectorAll<HTMLElement>("[data-tab-id]");
      for (const tab of tabEls) {
        const id = tab.dataset.tabId;
        if (!id || id === drag.draggingId) continue;
        const rect = tab.getBoundingClientRect();
        if (pointerX >= rect.left && pointerX <= rect.right) {
          const midX = rect.left + rect.width / 2;
          return { targetId: id, side: pointerX < midX ? "left" : "right" };
        }
      }
      return null;
    };

    const onMove = (e: PointerEvent) => {
      const drag = dragStateRef.current;
      if (!drag) return;
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      // Activate pointer capture once movement is confirmed.
      if (
        pendingCaptureRef.current &&
        (Math.abs(dx) > DRAG_ACTIVATION_PX || Math.abs(dy) > DRAG_ACTIVATION_PX)
      ) {
        try {
          pendingCaptureRef.current.el.setPointerCapture(pendingCaptureRef.current.pointerId);
        } catch {
          /* pointer may have been released before threshold reached */
        }
        pendingCaptureRef.current = null;
      }
      const drop = computeDropTarget(e.clientX);
      const next = drop ? { id: drop.targetId, side: drop.side } : { id: null, side: null };
      if (next.id !== dropTargetRef.current.id || next.side !== dropTargetRef.current.side) {
        dropTargetRef.current = next;
        setDropTargetId(next.id);
        setDropSide(next.side);
      }
    };

    const onUp = (e: PointerEvent) => {
      const drag = dragStateRef.current;
      pendingCaptureRef.current = null;
      if (!drag) return;
      const dx = Math.abs(e.clientX - drag.startX);
      const dy = Math.abs(e.clientY - drag.startY);
      const drop = dropTargetRef.current;

      if (dx < DRAG_ACTIVATION_PX && dy < DRAG_ACTIVATION_PX) {
        // Plain tap — safety net in case pointer capture swallowed the click.
        onActivateRef.current(drag.draggingId);
      } else if (drop.id && drop.side) {
        const currentIds = idsRef.current;
        const dragIdx = currentIds.indexOf(drag.draggingId);
        const dropIdx = currentIds.indexOf(drop.id);
        if (dragIdx !== -1 && dropIdx !== -1 && dragIdx !== dropIdx) {
          const next = [...currentIds];
          next.splice(dragIdx, 1);
          const insertIdx = drop.side === "left" ? dropIdx : dropIdx + 1;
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
    };

    document.addEventListener("pointermove", onMove);
    document.addEventListener("pointerup", onUp);
    document.addEventListener("pointercancel", onUp);
    return () => {
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerup", onUp);
      document.removeEventListener("pointercancel", onUp);
    };
  }, [containerRef]);

  return {
    draggingId,
    dropTargetId,
    dropSide,
    onTabPointerDown,
  };
}
