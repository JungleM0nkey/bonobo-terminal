import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  useCallback,
} from "react";
import type { Terminal as HeadlessTerminal } from "@xterm/headless";
import type { BlockOverlay, BlockMarker } from "./renderer/blockOverlay.js";
import { useToolStore } from "../../stores/toolStore.js";
import classes from "./BlockOverlayLayer.module.css";

/** Cell metrics + viewport position the renderer reports each frame. */
export interface CellMetrics {
  cellWidth: number;
  cellHeight: number;
}

export interface BlockOverlayLayerProps {
  term: HeadlessTerminal;
  overlay: BlockOverlay;
  metrics: CellMetrics;
  /** Buffer-Y of the topmost visible row. Re-rendered on scroll only. */
  viewportY: number;
  /** Container offset within the terminal panel (matches canvas position). */
  hostElement: HTMLElement | null;
}

/**
 * DOM overlay anchored to the terminal canvas. Renders:
 *   - Hover chip with `[copy]` and `[as md]` over the hovered block
 *   - Inline approval card with [Approve] / [Deny] buttons over pending blocks
 *
 * Pointer-events on the layer container are off so it doesn't steal canvas
 * mouse events; individual interactive children re-enable them.
 */
export function BlockOverlayLayer({
  term,
  overlay,
  metrics,
  viewportY,
  hostElement,
}: BlockOverlayLayerProps) {
  // Re-render when blocks change.
  const blocks = useSyncExternalStore(
    useCallback((cb) => overlay.subscribe(cb), [overlay]),
    () => overlay.list(),
    () => overlay.list(),
  );

  const [hoverId, setHoverId] = useState<string | null>(null);

  // Stable refs so the mousemove listener doesn't tear down on every scroll
  // tick (viewportY changes ~60Hz under heavy shell output).
  const viewportYRef = useRef(viewportY);
  const cellHeightRef = useRef(metrics.cellHeight);
  useEffect(() => {
    viewportYRef.current = viewportY;
  }, [viewportY]);
  useEffect(() => {
    cellHeightRef.current = metrics.cellHeight;
  }, [metrics.cellHeight]);

  useEffect(() => {
    if (!hostElement) return;
    const onMove = (e: MouseEvent) => {
      const rect = hostElement.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      if (px < 0 || py < 0 || px > rect.width || py > rect.height) {
        setHoverId(null);
        return;
      }
      const ch = cellHeightRef.current;
      if (ch <= 0) return;
      const row = Math.floor(py / ch);
      const bufferY = viewportYRef.current + row;
      const block = overlay.findAtBufferY(bufferY);
      setHoverId(block ? block.id : null);
    };
    const onLeave = () => setHoverId(null);
    hostElement.addEventListener("mousemove", onMove);
    hostElement.addEventListener("mouseleave", onLeave);
    return () => {
      hostElement.removeEventListener("mousemove", onMove);
      hostElement.removeEventListener("mouseleave", onLeave);
    };
  }, [hostElement, overlay]);

  const approvalBlocks = blocks.filter(
    (b) => b.kind === "approval" && b.approvalState === "pending",
  );

  return (
    <div className={classes.layer}>
      {hoverId &&
        (() => {
          const b = blocks.find((x) => x.id === hoverId);
          if (!b) return null;
          if (b.kind === "approval") return null; // approval card has its own actions
          return (
            <BlockHoverChip
              key={b.id}
              block={b}
              term={term}
              metrics={metrics}
              viewportY={viewportY}
            />
          );
        })()}

      {approvalBlocks.map((b) => (
        <ApprovalCard
          key={b.id}
          block={b}
          metrics={metrics}
          viewportY={viewportY}
        />
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Hover chip — top-right of the hovered block; copy / copy-as-md actions.
// ---------------------------------------------------------------------------

interface ChipProps {
  block: BlockMarker;
  term: HeadlessTerminal;
  metrics: CellMetrics;
  viewportY: number;
}

function BlockHoverChip({ block, term, metrics, viewportY }: ChipProps) {
  const top = (block.start.line - viewportY) * metrics.cellHeight;
  // Hide only when the block is fully outside the viewport. Allow one cell of
  // partial visibility at the top so the chip doesn't pop off prematurely.
  if (top < -metrics.cellHeight || top > term.rows * metrics.cellHeight) return null;

  const onCopy = () => {
    void navigator.clipboard.writeText(blockText(block, term));
  };
  const onCopyMd = () => {
    void navigator.clipboard.writeText(blockMarkdown(block, term));
  };

  return (
    <div
      className={classes.chip}
      style={{ top: top + 2 }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <button type="button" className={classes.chipButton} onClick={onCopy}>
        copy
      </button>
      <button type="button" className={classes.chipButton} onClick={onCopyMd}>
        as md
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Approval card — pending approval block; reads pendingApprovals from
// toolStore (the same map the chat-side ToolCallInline uses) and forwards
// approve/deny to the existing resolveCallback.
// ---------------------------------------------------------------------------

interface ApprovalCardProps {
  block: BlockMarker;
  metrics: CellMetrics;
  viewportY: number;
}

function ApprovalCard({ block, metrics, viewportY }: ApprovalCardProps) {
  const pending = useToolStore((s) => s.pendingApprovals.get(block.id) ?? null);
  if (!pending) return null;

  const top = (block.start.line - viewportY) * metrics.cellHeight;
  if (top < -metrics.cellHeight * 4) return null;

  const onApprove = () => pending.resolve("tool:approve");
  const onDeny = () => pending.resolve("tool:deny");

  return (
    <div
      className={classes.approval}
      style={{ top: top + 2 }}
      role="alertdialog"
      aria-label="Tool approval required"
    >
      <div className={classes.approvalHeader}>
        <strong>{pending.toolCall.name}</strong>
        {block.command ? (
          <span className={classes.approvalCmd}>· {block.command}</span>
        ) : null}
      </div>
      <div className={classes.approvalActions}>
        <button type="button" className={classes.approveBtn} onClick={onApprove}>
          Approve <kbd className={classes.kbd}>a</kbd>
        </button>
        <button type="button" className={classes.denyBtn} onClick={onDeny}>
          Deny <kbd className={classes.kbd}>d</kbd>
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Block content extraction — read text via translateToString.
// ---------------------------------------------------------------------------

function blockRows(block: BlockMarker): { start: number; end: number } {
  const start = block.start.line + 1; // skip the OSC line itself
  const end = block.end ? block.end.line : start;
  return { start, end };
}

function blockText(block: BlockMarker, term: HeadlessTerminal): string {
  const { start, end } = blockRows(block);
  const lines: string[] = [];
  for (let y = start; y <= end; y++) {
    const line = term.buffer.active.getLine(y);
    if (line) lines.push(line.translateToString(true));
  }
  return lines.join("\n");
}

function blockMarkdown(block: BlockMarker, term: HeadlessTerminal): string {
  const cmd = block.command ?? "";
  const body = blockText(block, term);
  const exit = block.exitCode === undefined ? "" : `\nexit ${block.exitCode}`;
  return "```sh\n" + (cmd ? `$ ${cmd}\n` : "") + body + exit + "\n```";
}
