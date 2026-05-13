import type { ReactNode } from "react";
import { IconTool } from "@tabler/icons-react";
import { Tooltip, KMapDetailSheet } from "@bonobo/ui";
import {
  capabilitiesFromRemoteModel,
  capabilitiesToTags,
  type PresetTag,
} from "@bonobo/shared-schemas";
import {
  CapabilityIcon,
  TAG_LABEL,
} from "../../views/models/components/capabilityBadge.js";
import type { KMapNodeData } from "./knowledgeMapData";
import classes from "./KMapDetailPanel.module.css";

/**
 * Extra runtime context the decorators need that doesn't live on the
 * `KMapNodeData` directly. Pulled from `useUIStore` at the call site in
 * <KMapDetailPanel> so each per-category decorator can stay pure.
 */
export interface NodeDecoratorContext {
  /** Active preset's vision flag. Used to seed `supportsVision` when
   *  deriving the LLM root's capability tags. */
  presetSupportsVision: boolean;
  /** Active preset's pricing — only meaningful for remote models. */
  presetPricing: { inputPerMillion: number; outputPerMillion: number } | null;
  /** Active preset's provider display name (e.g. "DeepInfra"). */
  presetProvider: string | null;
  /** Set of built-in tool names known to the catalog. Tools in this
   *  set are clickable (open <ToolSchemaModal>); MCP / unknown tools
   *  render as static rows. Pass an empty Set if the catalog hasn't
   *  loaded yet — the rows still render, just non-clickable. */
  builtinToolNames: Set<string>;
  /** Open the built-in tool detail modal. Wired in KnowledgeMapView to
   *  the same <ToolSchemaModal> used by the Settings tab. */
  onToolClick: (toolName: string) => void;
}

export interface DecoratedSlots {
  description?: ReactNode;
  capabilities?: ReactNode;
  facts?: ReactNode;
  /** Override for the Facts/Tools section heading. Used by tool-list
   *  decorators to surface the count ("Tools  5 total"). */
  factsLabel?: ReactNode;
}

/**
 * Map a node's category + data → richer slot content for
 * <KMapDetailSheet>. The default decorator (used for any category
 * without a specialised handler) renders the existing `description`
 * + `items` bullet list, preserving backward compatibility.
 */
export function decorateNode(
  node: KMapNodeData,
  ctx: NodeDecoratorContext,
): DecoratedSlots {
  switch (node.category) {
    case "llm":
      return decorateLlm(node, ctx);
    case "system":
      return decorateSystem(node);
    case "context":
      return decorateContext(node);
    case "tools":
      return decorateTools(node, ctx);
    case "mcp":
      return decorateMcp(node, ctx);
    default:
      return {};
  }
}

// ───────────────────────────────────────────────────────────────
// Helpers
// ───────────────────────────────────────────────────────────────

/** Render the canonical 8-tag capability grid. Tags absent on the
 *  model fade to 22% opacity so the user sees the full vocabulary at
 *  a glance — same idea as the Models > Remote capability filter. */
function CapabilityGrid({ tags }: { tags: Set<PresetTag> }) {
  // Order matches PRESET_TAG_ORDER from @bonobo/shared-schemas so the
  // grid reads consistently across surfaces (Browse / Installed /
  // Remote rows / detail sheet).
  const ORDER: PresetTag[] = [
    "thinking",
    "coding",
    "reasoning",
    "tool use",
    "agentic",
    "uncensored",
    "moe",
    "vision",
  ];
  return (
    <>
      {ORDER.map((tag) => {
        const present = tags.has(tag);
        return (
          <Tooltip
            key={tag}
            label={present ? TAG_LABEL[tag] : `${TAG_LABEL[tag]} — not available`}
          >
            <span className={classes.capChip} data-present={present || undefined}>
              <CapabilityIcon tag={tag} size={12} />
              <span className={classes.capLabel}>{TAG_LABEL[tag]}</span>
            </span>
          </Tooltip>
        );
      })}
    </>
  );
}

// ───────────────────────────────────────────────────────────────
// llm — full model card with capability badges + spec table
// ───────────────────────────────────────────────────────────────

function decorateLlm(node: KMapNodeData, ctx: NodeDecoratorContext): DecoratedSlots {
  // `items` on the LLM node currently carries free-form strings like
  // "32k context", "Native tool calling", "Remote provider". Parse the
  // context size out for the facts table; the structured booleans
  // come from `node.detail` + node.badge.
  const items = node.items ?? [];
  const ctxItem = items.find((i) => /context/i.test(i));
  const toolItem = items.find((i) => /tool calling/i.test(i));
  const hostItem = items.find((i) => /local|remote/i.test(i));
  const isRemote = node.badge === "REMOTE" || node.detail === "remote";

  // Derive the 8-tag capability set from the active preset. The label
  // serves as the keyword haystack; supportsTools maps to the
  // nativeToolCalling boolean (XML-injection mode still counts as
  // "tool use" — the model can call tools either way).
  const caps = capabilitiesFromRemoteModel({
    modelId: node.label,
    displayLabel: node.label,
    description: node.description ?? null,
    supportsVision: ctx.presetSupportsVision,
    supportsTools: true, // every preset supports tool calling in this app
    supportsThinking: false, // let keyword scan handle this
  });
  const presentTags = new Set(capabilitiesToTags(caps));

  const description = (
    <>
      <p style={{ margin: 0 }}>{node.description ?? "Active language model."}</p>
      {toolItem && (
        <p style={{ margin: "8px 0 0", opacity: 0.85 }}>
          <strong style={{ fontFamily: "var(--font-mono)", fontSize: 11 }}>
            Tool injection:
          </strong>{" "}
          {toolItem}
        </p>
      )}
    </>
  );

  const facts = (
    <KMapDetailSheet.Facts
      rows={[
        ctxItem
          ? { label: "Context", value: ctxItem.replace(/\s*context\s*/i, "").trim() }
          : null,
        hostItem ? { label: "Host", value: hostItem } : null,
        ctx.presetProvider ? { label: "Provider", value: ctx.presetProvider } : null,
        isRemote && ctx.presetPricing
          ? {
              label: "Pricing",
              value: `$${ctx.presetPricing.inputPerMillion.toFixed(2)} / $${ctx.presetPricing.outputPerMillion.toFixed(2)} per 1M`,
            }
          : null,
        { label: "Status", value: node.detail ?? node.status },
      ].filter((r): r is { label: string; value: string } => r !== null)}
    />
  );

  const capabilities = <CapabilityGrid tags={presentTags} />;

  // Drop the default "FACTS" section label — the spec table reads as a key/
  // value sheet on its own; the upstream label was visual noise. The empty
  // fragment causes the library's `_sectionLabel_` div to render empty,
  // and the `:empty` CSS rule below collapses its gradient underline so no
  // ghost line remains.
  return { description, capabilities, facts, factsLabel: <></> };
}

// ───────────────────────────────────────────────────────────────
// system — prompt builder + injection conditions
// ───────────────────────────────────────────────────────────────

function decorateSystem(node: KMapNodeData): DecoratedSlots {
  // The "System Prompt" root carries items[] of injection section names
  // ("Formatting rules", "Session state", …). For child nodes (rules,
  // session, etc.) items may carry sub-facts.
  if (!node.items || node.items.length === 0) {
    return {};
  }

  // Heuristic: if the items look like trigger-condition phrases (start
  // with capital + space-separated), render as bullets. If they look
  // like "Key: Value" pairs, render as a facts table.
  const looksLikeKv = node.items.every((i) => /:\s/.test(i));
  if (looksLikeKv) {
    return {
      factsLabel: <></>,
      facts: (
        <KMapDetailSheet.Facts
          rows={node.items.map((item) => {
            const idx = item.indexOf(": ");
            return {
              label: item.slice(0, idx),
              value: item.slice(idx + 2),
            };
          })}
        />
      ),
    };
  }

  return {
    factsLabel: <></>,
    facts: (
      <ul className={classes.injectionList}>
        {node.items.map((item) => (
          <li key={item} className={classes.injectionItem}>
            {item}
          </li>
        ))}
      </ul>
    ),
  };
}

// ───────────────────────────────────────────────────────────────
// context — 3-layer cards + live Qdrant/embedding stats
// ───────────────────────────────────────────────────────────────

function decorateContext(node: KMapNodeData): DecoratedSlots {
  const items = node.items ?? [];
  if (items.length === 0) return {};

  // `Embeddings` and `Knowledge Base` nodes carry rich live key:value
  // stats — the existing buildGraph already emits "Label: value"
  // strings. The Compactor / Tool Result Ager nodes use bullet phrases.
  const looksLikeKv = items.filter((i) => /:\s/.test(i)).length > items.length / 2;
  if (looksLikeKv) {
    return {
      factsLabel: <></>,
      facts: (
        <KMapDetailSheet.Facts
          rows={items.map((item) => {
            const idx = item.indexOf(": ");
            return idx > 0
              ? { label: item.slice(0, idx), value: item.slice(idx + 2) }
              : { label: "·", value: item };
          })}
        />
      ),
    };
  }

  return {
    factsLabel: <></>,
    facts: (
      <ul className={classes.injectionList}>
        {items.map((item) => (
          <li key={item} className={classes.injectionItem}>
            {item}
          </li>
        ))}
      </ul>
    ),
  };
}

// ───────────────────────────────────────────────────────────────
// tools — group grid + tool list
// ───────────────────────────────────────────────────────────────

function decorateTools(node: KMapNodeData, ctx: NodeDecoratorContext): DecoratedSlots {
  const items = node.items ?? [];
  if (items.length === 0) return {};

  // Tool-group root: items are "Group Name (N)" strings. The same
  // group names appear as outgoing connections in the sheet's
  // Connections rail, so the Facts list would just duplicate them —
  // skip the section entirely on the root.
  if (/\(\d+\)$/.test(items[0] ?? "")) {
    return {};
  }

  // Individual tool group (e.g. "Core Tools", "Web Tools"): items are
  // canonical tool names — all built-in.
  return {
    factsLabel: (
      <>
        Tools
        <span className={classes.factsLabelCount}>{items.length} total</span>
      </>
    ),
    facts: <ToolList items={items} kind="builtin" ctx={ctx} />,
  };
}

// ───────────────────────────────────────────────────────────────
// mcp — tool list grouped by risk tier (best-effort)
// ───────────────────────────────────────────────────────────────

function decorateMcp(node: KMapNodeData, ctx: NodeDecoratorContext): DecoratedSlots {
  const items = node.items ?? [];
  if (items.length === 0) {
    return {
      factsLabel: (
        <>
          Tools
          <span className={classes.factsLabelCount}>0 total</span>
        </>
      ),
      facts: (
        <em style={{ fontSize: 11, color: "var(--bonobo-color-dimmed)" }}>
          Server connected with no tools exposed.
        </em>
      ),
    };
  }

  // MCP tools are external by definition. They may or may not be
  // present in the built-in catalog — the ToolList picks the kind per
  // entry based on `ctx.builtinToolNames`.
  return {
    factsLabel: (
      <>
        Tools
        <span className={classes.factsLabelCount}>{items.length} total</span>
      </>
    ),
    facts: <ToolList items={items} kind="external" ctx={ctx} />,
  };
}

/**
 * Shared tool-list renderer. Each entry shows the IconTool glyph, the
 * tool name, and a small kind subtitle (Built-in / External). Built-in
 * tools become clickable buttons that open <ToolSchemaModal>; entries
 * outside the built-in catalog render as static rows.
 */
function ToolList({
  items,
  kind,
  ctx,
}: {
  items: string[];
  /** Default kind for entries in this list — the per-entry kind is
   *  overridden when `ctx.builtinToolNames` says otherwise. */
  kind: "builtin" | "external";
  ctx: NodeDecoratorContext;
}) {
  return (
    <ul className={classes.toolList}>
      {items.map((item) => {
        const isBuiltin = ctx.builtinToolNames.has(item);
        // For MCP tool-lists the default is "external" but if the same
        // tool name also exists in the built-in catalog, prefer the
        // clickable built-in path so the user gets a real schema modal.
        const effectiveKind = isBuiltin ? "builtin" : kind;
        const clickable = isBuiltin;
        const kindLabel = effectiveKind === "builtin" ? "Built-in" : "External (MCP)";
        const handleClick = () => {
          if (!clickable) return;
          ctx.onToolClick(item);
        };
        return (
          <li key={item} className={classes.toolItem}>
            <button
              type="button"
              className={classes.toolItemBtn}
              onClick={handleClick}
              disabled={!clickable}
              data-kind={effectiveKind}
              aria-label={
                clickable ? `Open ${item} schema` : `${item} (${kindLabel})`
              }
              title={clickable ? `Open ${item} schema` : undefined}
            >
              <span className={classes.toolItemIcon} aria-hidden="true">
                <IconTool size={13} stroke={1.6} />
              </span>
              <span className={classes.toolItemBody}>
                <span className={classes.toolItemName}>{item}</span>
                <span className={classes.toolItemKind} data-kind={effectiveKind}>
                  {kindLabel}
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
