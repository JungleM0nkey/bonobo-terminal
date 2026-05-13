import { useMemo } from "react";
import { KMapDetailSheet } from "@bonobo/ui";
import type { Edge, Node } from "@xyflow/react";
import { useUIStore } from "../../stores/uiStore.js";
import {
  getConnectionsForNode,
  type KMapNodeData,
} from "./knowledgeMapData";
import { decorateNode } from "./nodeDecorators";
import { ModelAvatar } from "../shared/ModelAvatar.js";

/**
 * Host wrapper around `<KMapDetailSheet>` (added in @bonobo/ui v1.6.0).
 *
 * Resolves the three things the library can't compute on its own:
 *   1. The set of `KMapConnection`s for the selected node — derived
 *      from the React Flow `edges` + `nodes` arrays.
 *   2. Per-category slot content via `decorateNode` (description,
 *      capabilities, facts).
 *   3. The real `<ModelAvatar>` for the LLM root header — passed
 *      through the new `headerIcon` prop instead of the old portal
 *      trick we used against the deprecated `<KMapDetailPanel>`.
 *
 * The legacy export name is kept so existing `KnowledgeMapView.tsx`
 * imports don't need to change.
 */
export function KMapDetailPanel({
  nodeData,
  nodes,
  edges,
  onClose,
  onRefresh,
  onNavigate,
  history,
  onBack,
  width,
  onWidthChange,
  builtinToolNames,
  onToolClick,
}: {
  nodeData: KMapNodeData;
  nodes: Node<KMapNodeData>[];
  edges: Edge[];
  onClose: () => void;
  onRefresh?: () => void;
  onNavigate?: (nodeId: string) => void;
  history?: string[];
  onBack?: () => void;
  width?: number;
  onWidthChange?: (px: number) => void;
  /** Names of tools known to the built-in catalog. Tools in this set
   *  become clickable rows that open `<ToolSchemaModal>`; others render
   *  as static rows labelled "External (MCP)". */
  builtinToolNames: Set<string>;
  onToolClick: (toolName: string) => void;
}) {
  // Find the node id matching the supplied data so we can derive
  // connections. The selected-node id is the single source of truth
  // upstream; we look it up here rather than threading it through.
  const selectedId = useMemo(() => {
    const match = nodes.find((n) => n.data === nodeData);
    return match?.id ?? null;
  }, [nodes, nodeData]);

  const connections = useMemo(() => {
    if (!selectedId) return [];
    return getConnectionsForNode(selectedId, edges, nodes);
  }, [selectedId, edges, nodes]);

  // Live preset metadata for the LLM root's capability derivation.
  const presetSupportsVision = useUIStore((s) => s.presetSupportsVision);
  const presetPricing = useUIStore((s) => s.presetPricing);
  const presetProvider = useUIStore((s) => s.presetProvider);

  const slots = useMemo(
    () =>
      decorateNode(nodeData, {
        presetSupportsVision,
        presetPricing,
        presetProvider,
        builtinToolNames,
        onToolClick,
      }),
    [
      nodeData,
      presetSupportsVision,
      presetPricing,
      presetProvider,
      builtinToolNames,
      onToolClick,
    ],
  );

  // Per-category nodeData fixups before handing to the sheet:
  //   • MCP nodes: surface the tool count next to the "TOOLS" heading
  //     inside the sheet, so the duplicate "X tools" in the status
  //     line becomes noise — strip `detail`.
  //   • Tool System root: the group-name items duplicate what the
  //     Connections rail already shows. The decorator returns no
  //     `facts` slot, but the sheet falls back to a default list when
  //     `nodeData.items` is non-empty — strip `items` so the Facts
  //     section drops entirely.
  const sheetNodeData = useMemo<KMapNodeData>(() => {
    if (nodeData.category === "mcp") {
      return { ...nodeData, detail: undefined };
    }
    if (nodeData.category === "tools" && /\(\d+\)$/.test(nodeData.items?.[0] ?? "")) {
      return { ...nodeData, items: undefined };
    }
    return nodeData;
  }, [nodeData]);

  // Use the real HF avatar for the LLM root when one is available;
  // otherwise let the sheet render its default poly icon.
  const avatarAuthor =
    typeof nodeData.avatarAuthor === "string" && nodeData.avatarAuthor
      ? nodeData.avatarAuthor
      : null;
  const headerIcon =
    avatarAuthor && nodeData.category === "llm" ? (
      <ModelAvatar
        avatarAuthor={avatarAuthor}
        presetLabel={nodeData.label}
        size={36}
      />
    ) : undefined;

  return (
    <KMapDetailSheet
      nodeData={sheetNodeData}
      connections={connections}
      onClose={onClose}
      onRefresh={onRefresh}
      onNavigate={onNavigate}
      description={slots.description}
      capabilities={slots.capabilities}
      facts={slots.facts}
      factsLabel={slots.factsLabel}
      headerIcon={headerIcon}
      history={history}
      onBack={onBack}
      width={width}
      onWidthChange={onWidthChange}
    />
  );
}
