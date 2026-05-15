import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  useCallback,
} from "react";
import type { Terminal as HeadlessTerminal } from "@xterm/headless";
import type { BlockOverlay, BlockMarker } from "./renderer/blockOverlay.js";
import type { ViewportYStore } from "./renderer/viewportStore.js";
import { useToolStore } from "../../stores/toolStore.js";
import classes from "./BlockOverlayLayer.module.css";

/** Cell metrics the renderer reports. Stable between font/DPR changes. */
export interface CellMetrics {
  cellWidth: number;
  cellHeight: number;
}

export interface BlockOverlayLayerProps {
  term: HeadlessTerminal;
  overlay: BlockOverlay;
  metrics: CellMetrics;
  /** Pub/sub for the topmost visible row. The layer subscribes imperatively
   *  and translates a single wrapper element — no React render per scroll. */
  viewportYStore: ViewportYStore;
  /** Container offset within the terminal panel (matches canvas position). */
  hostElement: HTMLElement | null;
}

/**
 * DOM overlay anchored to the terminal canvas. Renders:
 *   - Hover chip with `[copy]` and `[as md]` over the hovered block
 *   - Inline approval card with [Approve] / [Deny] buttons over pending blocks
 *
 * Positioning: children sit at buffer-absolute y (`block.start.line * cellHeight`)
 * inside a `.scroller` wrapper. The wrapper translates by `-viewportY * ch`
 * via an imperative subscription, so scroll events never reach React.
 *
 * Pointer-events on the layer container are off so it doesn't steal canvas
 * mouse events; individual interactive children re-enable them.
 */
export function BlockOverlayLayer({
  term,
  overlay,
  metrics,
  viewportYStore,
  hostElement,
}: BlockOverlayLayerProps) {
  // Re-render when blocks change.
  const blocks = useSyncExternalStore(
    useCallback((cb) => overlay.subscribe(cb), [overlay]),
    () => overlay.list(),
    () => overlay.list(),
  );

  const [hoverId, setHoverId] = useState<string | null>(null);
  const scrollerRef = useRef<HTMLDivElement | null>(null);

  // Imperative scroll sync — writes `transform: translateY(...)` directly to
  // the wrapper. Subscribes once per mount (or when cellHeight changes); no
  // React render fires on scroll.
  useEffect(() => {
    const apply = (v: number) => {
      const el = scrollerRef.current;
      if (!el) return;
      el.style.transform = `translateY(${-v * metrics.cellHeight}px)`;
    };
    apply(viewportYStore.get());
    return viewportYStore.subscribe(apply);
  }, [viewportYStore, metrics.cellHeight]);

  // Cached host rect for the hover-row check. Invalidated on resize/scroll
  // so we don't pay a forced layout per mousemove (terminal panel doesn't
  // move during scroll, so the cache holds 99% of the time).
  useEffect(() => {
    if (!hostElement) return;
    let rectCache: DOMRect = hostElement.getBoundingClientRect();
    const refreshRect = () => {
      rectCache = hostElement.getBoundingClientRect();
    };
    const ro = new ResizeObserver(refreshRect);
    ro.observe(hostElement);
    window.addEventListener("scroll", refreshRect, true);
    window.addEventListener("resize", refreshRect);

    const onMove = (e: MouseEvent) => {
      const rect = rectCache;
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      if (px < 0 || py < 0 || px > rect.width || py > rect.height) {
        setHoverId(null);
        return;
      }
      const ch = metrics.cellHeight;
      if (ch <= 0) return;
      const row = Math.floor(py / ch);
      const bufferY = viewportYStore.get() + row;
      const block = overlay.findAtBufferY(bufferY);
      setHoverId(block ? block.id : null);
    };
    const onLeave = () => setHoverId(null);
    hostElement.addEventListener("mousemove", onMove);
    hostElement.addEventListener("mouseleave", onLeave);
    return () => {
      ro.disconnect();
      window.removeEventListener("scroll", refreshRect, true);
      window.removeEventListener("resize", refreshRect);
      hostElement.removeEventListener("mousemove", onMove);
      hostElement.removeEventListener("mouseleave", onLeave);
    };
  }, [hostElement, overlay, viewportYStore, metrics.cellHeight]);

  const approvalBlocks = blocks.filter(
    (b) => b.kind === "approval" && b.approvalState === "pending",
  );

  return (
    <div className={classes.layer}>
      <div ref={scrollerRef} className={classes.scroller}>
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
              />
            );
          })()}

        {approvalBlocks.map((b) => (
          <ApprovalCard
            key={b.id}
            block={b}
            metrics={metrics}
          />
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Hover chip — top-right of the hovered block; copy / copy-as-md actions.
// Positioned at the block's buffer-absolute Y; the parent .scroller handles
// the viewport offset.
// ---------------------------------------------------------------------------

interface ChipProps {
  block: BlockMarker;
  term: HeadlessTerminal;
  metrics: CellMetrics;
}

function BlockHoverChip({ block, term, metrics }: ChipProps) {
  const top = block.start.line * metrics.cellHeight;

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
}

function ApprovalCard({ block, metrics }: ApprovalCardProps) {
  const pending = useToolStore((s) => s.pendingApprovals.get(block.id) ?? null);
  if (!pending) return null;

  const top = block.start.line * metrics.cellHeight;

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
