/**
 * Camera control for the 3D memory graph.
 *
 * Owns: zoom-to-node focus, fit-all view, reset cycle (seed ↔ fitAll), and
 * snapshot persistence so toggling away and back to the Memory view restores
 * the prior camera + selection.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { GRAPH_FIT_ALL_MS, GRAPH_FOCUS_TRANSITION_MS } from "../../config/timing";
import { nodeSize } from "./memoryGraphData";
import type { MemoryGraphNode } from "./memoryGraphData";
import {
  useMemoryGraphStore,
  type CameraSnapshot,
  type ResetMode,
} from "../../stores/memoryGraphStore.js";
import type { GraphData } from "./useMemoryGraphData";

const NODE_REL_SIZE = 4;
const FOCUS_DISTANCE_MULT = 5;
const MIN_FOCUS_DISTANCE = 80;
const FIT_ALL_PADDING = 60;
/** Multiplicative zoom step. <1 zooms in (camera moves toward target); >1 zooms out. */
const ZOOM_STEP = 0.8;
const ZOOM_TRANSITION_MS = 180;
const MIN_ZOOM_DISTANCE = 30;
const MAX_ZOOM_DISTANCE = 4000;

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface ForceGraphInstance {
  camera?: () => unknown;
  controls?: () => unknown;
  cameraPosition?: (pos: Vec3, lookAt?: Vec3, ms?: number) => void;
  zoomToFit?: (ms?: number, padding?: number) => void;
}

/** Read camera + orbit pivot. Returns null until the graph is fully ready. */
function captureSnapshot(fg: ForceGraphInstance | null): CameraSnapshot | null {
  if (!fg) return null;
  try {
    const camera = fg.camera?.() as { position?: Vec3 } | undefined;
    const controls = fg.controls?.() as { target?: Vec3 } | undefined;
    if (!camera?.position || !controls?.target) return null;
    return {
      pos: { x: camera.position.x, y: camera.position.y, z: camera.position.z },
      lookAt: { x: controls.target.x, y: controls.target.y, z: controls.target.z },
    };
  } catch {
    return null;
  }
}

/** Compute camera position offset from the node along the current view ray
 *  so the camera approaches the node from where the user was already looking. */
function computeFocusPos(cameraPos: Vec3, node: Vec3, distance: number): Vec3 {
  const dx = cameraPos.x - node.x;
  const dy = cameraPos.y - node.y;
  const dz = cameraPos.z - node.z;
  const len = Math.hypot(dx, dy, dz) || 1;
  return {
    x: node.x + (dx / len) * distance,
    y: node.y + (dy / len) * distance,
    z: node.z + (dz / len) * distance,
  };
}

/** Move the camera to frame `node` with no selection side-effect. Pure
 *  imperative — caller decides whether to also update selection state. */
function focusCameraOnNode(
  fg: ForceGraphInstance,
  node: { pos: Vec3; tokens: number },
): void {
  const camera = fg.camera?.() as { position?: Vec3 } | undefined;
  const cameraPos = camera?.position ?? { x: 0, y: 0, z: 200 };
  const distance = Math.max(
    MIN_FOCUS_DISTANCE,
    nodeSize(node.tokens) * NODE_REL_SIZE * FOCUS_DISTANCE_MULT,
  );
  const newPos = computeFocusPos(cameraPos, node.pos, distance);
  try {
    fg.cameraPosition?.(newPos, node.pos, GRAPH_FOCUS_TRANSITION_MS);
  } catch {
    // graph not ready
  }
}

/** Extract `{x, y, z}` if all three are real numbers; else null. */
function nodePos(node: MemoryGraphNode): Vec3 | null {
  if (node.x == null || node.y == null || node.z == null) return null;
  return { x: node.x as number, y: node.y as number, z: node.z as number };
}

export interface UseMemoryGraphCameraOptions {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  graphRef: React.MutableRefObject<any>;
  graphData: GraphData;
  originalPromptId: string | null;
  activeConversationId: string | null;
}

export interface UseMemoryGraphCameraReturn {
  selectedNodeId: string | null;
  selectedNode: MemoryGraphNode | null;
  /** Last-known label for the selected node, even if `graphData.nodes` hasn't
   *  loaded yet on remount — lets the controls bar render without flashing. */
  selectedNodeLabel: string | null;
  /** What the next Reset tap will do — exposed so the bar can show a tooltip. */
  nextResetMode: ResetMode;
  /** Center camera on a node (with selection). */
  focusNode: (node: MemoryGraphNode) => void;
  /** Fit all nodes in view (deselect). */
  fitAll: () => void;
  /** Move camera toward the current orbit target. */
  zoomIn: () => void;
  /** Move camera away from the current orbit target. */
  zoomOut: () => void;
  /** Cycle: seed-focus (no select) → fitAll → seed-focus → …
   *  Retained for any consumer still wiring a single dual-mode reset; the
   *  CanvasCameraControls toolbar prefers the explicit `focusSeed` + `fitAll`
   *  pair. */
  resetCycle: () => void;
  /** Focus the camera on the seed/origin prompt node, deselecting whatever
   *  was selected. Single-purpose — no internal cycle state. */
  focusSeed: () => void;
  /** Hand to ForceGraph3D's onEngineStop prop. */
  handleEngineStop: () => void;
  /** True once the camera has either restored a persisted snapshot or
   *  completed its auto-focus tween onto the seed node. While false, the
   *  view layer shows a loading overlay so the user never sees the d3
   *  engine churning with the camera parked at the library's default. */
  cameraReady: boolean;
}

export function useMemoryGraphCamera(
  opts: UseMemoryGraphCameraOptions,
): UseMemoryGraphCameraReturn {
  const { graphRef, graphData, originalPromptId, activeConversationId } = opts;

  const selectedNodeId = useMemoryGraphStore((s) => s.selectedNodeId);
  const selectedNodeLabel = useMemoryGraphStore((s) => s.selectedNodeLabel);
  const cameraSnapshot = useMemoryGraphStore((s) => s.cameraSnapshot);
  const nextResetMode = useMemoryGraphStore((s) => s.nextResetMode);
  const hasAutoFocused = useMemoryGraphStore((s) => s.hasAutoFocused);
  const setSelection = useMemoryGraphStore((s) => s.setSelection);
  const setNextResetMode = useMemoryGraphStore((s) => s.setNextResetMode);
  const markAutoFocused = useMemoryGraphStore((s) => s.markAutoFocused);
  const syncConversation = useMemoryGraphStore((s) => s.syncConversation);

  // Snapshot at mount-time. Cleared on conversation change so the new conv's
  // engineStop runs auto-focus instead of seeing an old snapshot.
  const initialSnapshotRef = useRef<CameraSnapshot | null>(cameraSnapshot);

  // `cameraReady` flips true once the user-visible camera is in its
  // "correct" framing (snapshot restored or auto-focus tween settled).
  // Lazy init cross-checks the snapshot belongs to the active conversation
  // — otherwise we'd briefly render with `cameraReady=true` against a stale
  // snapshot before the conv-sync effect flips it back to false (one-frame
  // flash with no overlay).
  const [cameraReady, setCameraReady] = useState<boolean>(() => {
    const s = useMemoryGraphStore.getState();
    return !!s.cameraSnapshot && s.conversationId === activeConversationId;
  });

  // Sync conversation: clears selection/snapshot/auto-focus flag if the active
  // conv changed since last open. Also clears `initialSnapshotRef` when the
  // conv actually changed, so the next engineStop runs auto-focus on the new
  // conv's seed. Crucially, we DO NOT clear the ref when the conv is unchanged
  // (e.g. page reload onto the same conversation), because that would wipe the
  // persisted snapshot before the restore-polling effect can apply it.
  useEffect(() => {
    const prevConvId = useMemoryGraphStore.getState().conversationId;
    syncConversation(activeConversationId);
    if (prevConvId !== activeConversationId) {
      initialSnapshotRef.current = null;
      // New conversation = new seed to find; show the loader again until
      // auto-focus completes.
      setCameraReady(false);
    }
  }, [activeConversationId, syncConversation]);

  // Persist camera on unmount. Reads live values from the graph instance.
  useEffect(() => {
    return () => {
      const snap = captureSnapshot(graphRef.current);
      if (snap) useMemoryGraphStore.getState().setCameraSnapshot(snap);
    };
  }, [graphRef]);

  // Restore snapshot as soon as the graph instance is available — mirror the
  // existing setup polling pattern so we don't fight the async ForceGraph3D
  // mount. If there's no snapshot, the seed-focus logic in handleEngineStop
  // takes over once positions are stable.
  useEffect(() => {
    const snap = initialSnapshotRef.current;
    if (!snap) return;
    let cancelled = false;
    // Latest pending retry handle. Cleared on cleanup so a queued callback
    // can't fire post-unmount and reach into a disposed ForceGraph3D instance.
    let retryHandle: ReturnType<typeof setTimeout> | null = null;
    const attempt = (tries: number) => {
      if (cancelled) return;
      const fg = graphRef.current as ForceGraphInstance | null;
      if (!fg) {
        if (tries < 40) retryHandle = setTimeout(() => attempt(tries + 1), 100);
        return;
      }
      try {
        // 0ms transition = instant snap, no flicker through default position.
        fg.cameraPosition?.(snap.pos, snap.lookAt, 0);
        setCameraReady(true);
      } catch {
        // graph not ready
      }
    };
    attempt(0);
    return () => {
      cancelled = true;
      if (retryHandle != null) {
        clearTimeout(retryHandle);
        retryHandle = null;
      }
    };
  }, [graphRef]);

  const focusNode = useCallback(
    (node: MemoryGraphNode) => {
      const fg = graphRef.current as ForceGraphInstance | null;
      if (!fg) return;
      const pos = nodePos(node);
      if (!pos) return;
      focusCameraOnNode(fg, { pos, tokens: node.tokens ?? 0 });
      setSelection(node.id, node.label);
      // Next reset should toggle back to fit-all, since user is currently focused.
      setNextResetMode("fitAll");
    },
    [graphRef, setSelection, setNextResetMode],
  );

  const fitAll = useCallback(() => {
    const fg = graphRef.current as ForceGraphInstance | null;
    if (!fg) return;
    try {
      fg.zoomToFit?.(GRAPH_FIT_ALL_MS, FIT_ALL_PADDING);
    } catch {
      // ignore
    }
    setSelection(null, null);
    setNextResetMode("seed");
  }, [graphRef, setSelection, setNextResetMode]);

  /** Scale camera distance by `factor` (≈ multiplicative zoom). Preserves
   *  the current orbit target so subsequent drags rotate around the same
   *  pivot. Clamped so the user can't fly inside the focused node or end
   *  up so far away the cluster collapses to a dot. */
  const zoomBy = useCallback(
    (factor: number) => {
      const fg = graphRef.current as ForceGraphInstance | null;
      if (!fg) return;
      try {
        const camera = fg.camera?.() as { position?: Vec3 } | undefined;
        const controls = fg.controls?.() as { target?: Vec3 } | undefined;
        const camPos = camera?.position;
        const target = controls?.target ?? { x: 0, y: 0, z: 0 };
        if (!camPos) return;
        const dx = camPos.x - target.x;
        const dy = camPos.y - target.y;
        const dz = camPos.z - target.z;
        const dist = Math.hypot(dx, dy, dz) || 1;
        const newDist = Math.min(MAX_ZOOM_DISTANCE, Math.max(MIN_ZOOM_DISTANCE, dist * factor));
        const k = newDist / dist;
        const newPos: Vec3 = {
          x: target.x + dx * k,
          y: target.y + dy * k,
          z: target.z + dz * k,
        };
        fg.cameraPosition?.(newPos, target, ZOOM_TRANSITION_MS);
      } catch {
        // graph not ready
      }
    },
    [graphRef],
  );

  const zoomIn = useCallback(() => zoomBy(ZOOM_STEP), [zoomBy]);
  const zoomOut = useCallback(() => zoomBy(1 / ZOOM_STEP), [zoomBy]);

  /** Internal: focus the seed node WITHOUT selecting it (for Reset taps). */
  const focusSeedSilent = useCallback(() => {
    if (!originalPromptId) return;
    const seed = graphData.nodes.find((n) => n.id === originalPromptId);
    if (!seed) return;
    const pos = nodePos(seed);
    if (!pos) return;
    const fg = graphRef.current as ForceGraphInstance | null;
    if (!fg) return;
    focusCameraOnNode(fg, { pos, tokens: seed.tokens ?? 0 });
    setSelection(null, null);
  }, [graphRef, graphData.nodes, originalPromptId, setSelection]);

  const resetCycle = useCallback(() => {
    if (nextResetMode === "seed") {
      focusSeedSilent();
      setNextResetMode("fitAll");
    } else {
      fitAll();
      // fitAll() already sets nextResetMode → "seed".
    }
  }, [nextResetMode, focusSeedSilent, fitAll, setNextResetMode]);

  const handleEngineStop = useCallback(() => {
    // Auto-focus once per conversation, only when no snapshot was restored.
    if (hasAutoFocused) return;
    if (initialSnapshotRef.current) {
      // Snapshot already restored; mark as if we auto-focused so we don't
      // override the user's saved view on the next engine cooldown.
      markAutoFocused();
      setCameraReady(true);
      return;
    }
    if (!originalPromptId) return;
    const seed = graphData.nodes.find((n) => n.id === originalPromptId);
    if (!seed || seed.x == null) return;
    focusNode(seed);
    markAutoFocused();
    // Flip ready AFTER the focus tween settles so the loader covers the
    // entire pre-focus + tween window. +50 ms cushion for the lookAt
    // sub-tween (cameraPosition's lookAt animates for ms/3, but we want
    // the user to see a fully-framed shot before fading in).
    setTimeout(() => setCameraReady(true), GRAPH_FOCUS_TRANSITION_MS + 50);
  }, [hasAutoFocused, originalPromptId, graphData.nodes, focusNode, markAutoFocused]);

  // Memoize: `graphData.nodes` is stable across renders within a single
  // `mergeGraphData` cycle, so we should only re-find on real changes. Without
  // this, the rAF loop in `useNodeHighlight` re-renders the host component and
  // turns this into a per-frame `.find()` that returns a new reference each
  // time, defeating downstream `useMemo` deps.
  const selectedNode = useMemo<MemoryGraphNode | null>(
    () =>
      selectedNodeId
        ? graphData.nodes.find((n) => n.id === selectedNodeId) ?? null
        : null,
    [selectedNodeId, graphData.nodes],
  );

  return {
    cameraReady,
    selectedNodeId,
    selectedNode,
    selectedNodeLabel,
    nextResetMode,
    focusNode,
    fitAll,
    zoomIn,
    zoomOut,
    resetCycle,
    focusSeed: focusSeedSilent,
    handleEngineStop,
  };
}
