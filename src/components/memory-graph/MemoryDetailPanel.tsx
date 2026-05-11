/**
 * Host wrapper for the library's `<MemoryDetailPanel>`. Owns:
 *   1. Variant derivation from `node.type` (chat | memory | tool | system).
 *   2. Lazy memory-body fetch via `useMemoryBody` for memory nodes
 *      (graph payload no longer inlines `fullContent` for memories).
 *   3. ChatStyleMessageBody composition for user/assistant nodes so the
 *      identity row + body render as a single chat-style card.
 *
 * Identity-row extras (avatar, name, time, conversation title, etc.) are
 * still derived once at the call-site via `buildDetailContext` and spread
 * in.
 */

import type { ReactNode } from "react";
import {
  MemoryDetailPanel as LibMemoryDetailPanel,
  ChatStyleMessageBody,
} from "@bonobo/ui";
import type {
  MemoryDetailPanelProps as LibMemoryDetailPanelProps,
  MemoryDetailVariant,
} from "@bonobo/ui";
import { useMemoryBody } from "./useMemoryBody.js";
import type { MemoryGraphNode } from "./memoryGraphData";

function variantFor(type: MemoryGraphNode["type"]): MemoryDetailVariant {
  switch (type) {
    case "user":
    case "assistant":
      return "chat";
    case "memory":
      return "memory";
    case "tool":
      return "tool";
    case "system":
      return "system";
  }
}

export type MemoryDetailPanelProps = Omit<
  LibMemoryDetailPanelProps,
  "variant" | "body" | "loadingBody"
>;

export function MemoryDetailPanel(props: MemoryDetailPanelProps) {
  const { node } = props;
  const variant = variantFor(node.type);

  // Memory bodies are lazy. The hook returns IDLE for null pointId, so it's
  // safe to call unconditionally — only fetches when node is a memory with
  // a resolvable Qdrant point ID.
  const isMemory = node.type === "memory";
  const pointId = isMemory
    ? (node as { pointId?: string }).pointId ?? null
    : null;
  const memBody = useMemoryBody(pointId);

  let body: ReactNode | undefined;
  let loadingBody = false;

  if (isMemory) {
    if (memBody.loading) {
      loadingBody = true;
    } else if (memBody.data) {
      body = <MemoryBodyText text={memBody.data.content} />;
    } else if (memBody.error) {
      body = <MemoryBodyText text={`(${memBody.error})`} dim />;
    } else if (node.fullContent) {
      // Pre-1.5 payload fallback: backend may still inline fullContent.
      body = <MemoryBodyText text={node.fullContent} />;
    } else if (node.label) {
      // No pointId AND no body — the only thing we have is the label.
      body = <MemoryBodyText text={node.label} dim />;
    }
  } else if (node.type === "user" || node.type === "assistant") {
    if (node.fullContent) {
      body = (
        <ChatStyleMessageBody
          role={node.type}
          text={node.fullContent}
          maxHeight={320}
        />
      );
    }
  }

  const source = isMemory
    ? memBody.data?.source ?? null
    : undefined;
  const score = isMemory
    ? (() => {
        const raw = (node as { score?: unknown }).score;
        return typeof raw === "number" ? raw : null;
      })()
    : undefined;

  return (
    <LibMemoryDetailPanel
      {...props}
      variant={variant}
      body={body}
      loadingBody={loadingBody}
      {...(source !== undefined ? { source } : {})}
      {...(score !== undefined ? { score } : {})}
    />
  );
}

// ── Internal: plain-text memory body ────────────────────────────────────

function MemoryBodyText({ text, dim = false }: { text: string; dim?: boolean }) {
  return (
    <div
      style={{
        fontFamily: "var(--font-mono)",
        fontSize: 11,
        lineHeight: 1.55,
        color: dim ? "var(--bonobo-color-dimmed)" : "var(--bonobo-color-gray-3)",
        whiteSpace: "pre-wrap",
        wordBreak: "break-word",
        maxHeight: "60vh",
        overflowY: "auto",
        padding: "10px 12px",
        background: "var(--bonobo-color-dark-6)",
        borderLeft: "2px solid color-mix(in srgb, #06b6d4 60%, transparent)",
        fontStyle: dim ? "italic" : "normal",
      }}
    >
      {text}
    </div>
  );
}
