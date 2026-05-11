/**
 * Host wrapper for the library's `<ConversationSummaryPanel>`. Bridges the
 * app stores to the library's plain-data props.
 *
 * Wiring contract:
 *   - `nodes` comes from `useMemoryGraphData`.
 *   - `stats` comes from the same hook.
 *   - `selectedNodeId` is the camera/selection single source of truth from
 *     `useMemoryGraphCamera` — the same value the 3D scene reads.
 *   - `onNodeSelect` is the shared focus handler: it calls `focusNode` to
 *     move the camera, and (when the node has a `messageIndex`) emits the
 *     `scrollToMessage` signal so the main chat panel scrolls to the same
 *     turn. The 3D `onNodeClick` path uses the same handler — see
 *     `MemoryGraphView.tsx`.
 */

import { ConversationSummaryPanel as LibConversationSummaryPanel } from "@bonobo/ui";
import type { MemoryGraphNode, MemoryGraphStats } from "./memoryGraphData";

export interface ConversationSummaryPanelProps {
  stats: MemoryGraphStats;
  nodes: MemoryGraphNode[];
  selectedNodeId: string | null;
  onNodeSelect: (node: MemoryGraphNode) => void;
}

export function ConversationSummaryPanel(props: ConversationSummaryPanelProps) {
  return <LibConversationSummaryPanel {...props} />;
}
