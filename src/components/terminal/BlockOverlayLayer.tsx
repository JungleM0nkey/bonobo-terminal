import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  useCallback,
  type CSSProperties,
} from "react";
import type { Terminal as HeadlessTerminal } from "@xterm/headless";
import type { BlockOverlay, BlockMarker } from "./renderer/blockOverlay.js";
import { useToolStore } from "../../stores/toolStore.js";

/** Cell metrics + viewport position the renderer reports each frame. */
export interface CellMetrics {
  cellWidth: number;
  cellHeight: number;
}

export interface BlockOverlayLayerProps {
  term: HeadlessTerminal;
  overlay: BlockOverlay;
  metrics: CellMetrics;
  /** Buffer-Y of the topmost visible row. Subscribe in the parent. */
  viewportY: number;
  /** Container offset within the terminal panel (matches canvas position). */
  hostElement: HTMLElement | null;
}

/**
 * DOM overlay anchored to the terminal canvas. Renders:
 *   - Hover chip with `[copy]` and `[copy as md]` over the hovered block
 *   - Inline approval card with [a]pprove / [d]eny buttons over pending blocks
 *
 * All positions are computed in CSS pixels using cell metrics + viewport offset.
 * Pointer-events on the overlay container are off so it doesn't steal canvas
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

  // Hover state — one block at a time.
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

  // Approval blocks always render their UI (regardless of hover).
  const approvalBlocks = blocks.filter(
    (b) => b.kind === "approval" && b.approvalState === "pending",
  );

  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        pointerEvents: "none",
        overflow: "hidden",
        zIndex: 5,
      }}
    >
      {hoverId &&
        (() => {
          const b = blocks.find((x) => x.id === hoverId);
          if (!b) return null;
          // Don't show hover chip on approval blocks (their card already has actions).
          if (b.kind === "approval") return null;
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
    const text = blockText(block, term);
    void navigator.clipboard.writeText(text);
  };
  const onCopyMd = () => {
    void navigator.clipboard.writeText(blockMarkdown(block, term));
  };

  const style: CSSProperties = {
    position: "absolute",
    top: top + 2,
    right: 6,
    pointerEvents: "auto",
    display: "flex",
    gap: 4,
    padding: "2px 4px",
    background: "rgba(20, 22, 30, 0.85)",
    border: "1px solid rgba(255,255,255,0.12)",
    borderRadius: 4,
    fontSize: 11,
    fontFamily: "system-ui, sans-serif",
    color: "#c0caf5",
    boxShadow: "0 2px 8px rgba(0,0,0,0.4)",
  };

  return (
    <div style={style} onMouseDown={(e) => e.stopPropagation()}>
      <ChipButton onClick={onCopy} label="copy" />
      <ChipButton onClick={onCopyMd} label="as md" />
    </div>
  );
}

function ChipButton({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        background: "transparent",
        border: "none",
        color: "inherit",
        fontFamily: "inherit",
        fontSize: "inherit",
        cursor: "pointer",
        padding: "1px 4px",
      }}
    >
      {label}
    </button>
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

  const wrapper: CSSProperties = {
    position: "absolute",
    top: top + 2,
    left: 8,
    right: 8,
    pointerEvents: "auto",
    background: "rgba(38, 44, 64, 0.95)",
    border: "1px solid rgba(247, 168, 64, 0.6)",
    borderRadius: 6,
    padding: "8px 12px",
    color: "#c0caf5",
    fontFamily: "system-ui, sans-serif",
    fontSize: 12,
    boxShadow: "0 4px 16px rgba(0,0,0,0.5)",
    display: "flex",
    flexDirection: "column",
    gap: 8,
  };

  return (
    <div style={wrapper} role="alertdialog" aria-label="Tool approval required">
      <div>
        <strong>{pending.toolCall.name}</strong>
        {block.command ? <span style={{ opacity: 0.75 }}> · {block.command}</span> : null}
      </div>
      <div style={{ display: "flex", gap: 8 }}>
        <ActionButton onClick={onApprove} kind="approve">
          Approve <kbd style={kbdStyle}>a</kbd>
        </ActionButton>
        <ActionButton onClick={onDeny} kind="deny">
          Deny <kbd style={kbdStyle}>d</kbd>
        </ActionButton>
      </div>
    </div>
  );
}

const kbdStyle: CSSProperties = {
  marginLeft: 6,
  padding: "0 4px",
  border: "1px solid rgba(255,255,255,0.18)",
  borderRadius: 3,
  fontFamily: "monospace",
  fontSize: 10,
  opacity: 0.75,
};

function ActionButton({
  onClick,
  kind,
  children,
}: {
  onClick: () => void;
  kind: "approve" | "deny";
  children: React.ReactNode;
}) {
  const bg = kind === "approve" ? "rgba(120, 200, 120, 0.18)" : "rgba(220, 110, 110, 0.18)";
  const border = kind === "approve" ? "rgba(120, 200, 120, 0.6)" : "rgba(220, 110, 110, 0.6)";
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        background: bg,
        border: `1px solid ${border}`,
        borderRadius: 4,
        padding: "4px 10px",
        color: "inherit",
        fontFamily: "inherit",
        fontSize: "inherit",
        cursor: "pointer",
      }}
    >
      {children}
    </button>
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
