// src/components/memory-graph/ContextRowMeta.tsx
/**
 * Per-row metadata renderer for the 3D context-tree sidebar.
 *
 * Two variants share data and helpers so the collapsed-header chips and the
 * expanded-body footer stay in sync as new fields land on `MemoryGraphNode`.
 */

import type { ReactNode } from "react";
import { ModelAvatar } from "../shared/ModelAvatar.js";
import type { MemoryGraphNode } from "./memoryGraphData";
import {
  formatAbsolute,
  formatDuration,
  formatRelative,
  formatTokens,
  formatTokensPerSec,
} from "./metaFormat.js";
import classes from "./ContextRowMeta.module.css";

// Sidebar-specific fields on MemoryGraphNode (model, tokensTotal, etc.) are
// declared via module augmentation in src/types/bonoboUi.d.ts so the reads
// below are typed without a Record<string, unknown> cast.

function memoryScore(node: MemoryGraphNode): number | undefined {
  // `score` is a memory-only field carried by the host's graph service; not
  // yet in the upstream schema. The open-index signature accepts it as
  // `unknown`, so we narrow at the read site.
  const v = (node as { score?: unknown }).score;
  return typeof v === "number" ? v : undefined;
}

function memoryPointId(node: MemoryGraphNode): string | undefined {
  return typeof node.pointId === "string" ? node.pointId : undefined;
}

// ───────────────────────────────────────────────────────────────
// Collapsed-header chips
// ───────────────────────────────────────────────────────────────

interface ChipsProps {
  node: MemoryGraphNode;
  /** True when the row is in the unlinked tail group (sidebar passes through). */
  unlinked?: boolean;
}

export function ContextRowChips({ node, unlinked }: ChipsProps) {
  const chips: ReactNode[] = [];

  if (unlinked) {
    chips.push(
      <span key="unlinked" className={classes.chip} data-unlinked>
        unlinked
      </span>,
    );
  }

  if (node.type === "memory") {
    const score = memoryScore(node);
    if (score !== undefined) {
      chips.push(
        <span key="score" className={classes.chip} title="Similarity score">
          {score.toFixed(2)}
        </span>,
      );
    }
  }

  if (node.type === "assistant") {
    const { model, modelAvatarAuthor, tokensPerSec } = node;
    if (model) {
      // Bare avatar (no chip border) — the icon is already self-contained;
      // wrapping it in a 1px-border chip just adds noise.
      chips.push(
        <span key="model" className={classes.chipAvatarBare} title={model}>
          <ModelAvatar
            avatarAuthor={modelAvatarAuthor ?? null}
            presetLabel={model}
            size={12}
            className={classes.chipAvatar}
          />
        </span>,
      );
    }
    if (node.generationMs != null) {
      chips.push(
        <span
          key="gen"
          className={`${classes.chip} ${classes.numeric}`}
          title={`Generation time${tokensPerSec ? ` · ${formatTokensPerSec(tokensPerSec)}` : ""}`}
        >
          {formatDuration(node.generationMs)}
        </span>,
      );
    }
  }

  if (node.timestamp != null) {
    chips.push(
      <span
        key="ts"
        className={classes.chip}
        title={formatAbsolute(node.timestamp)}
      >
        {formatRelative(node.timestamp)}
      </span>,
    );
  }

  if (chips.length === 0) return null;
  return <>{chips}</>;
}

// ───────────────────────────────────────────────────────────────
// Expanded-body footer
// ───────────────────────────────────────────────────────────────

interface FooterProps {
  node: MemoryGraphNode;
}

export function ContextRowFooter({ node }: FooterProps) {
  const groups: ReactNode[] = [];

  if (node.type === "assistant") {
    const { model, modelAvatarAuthor, tokensTotal, tokensPerSec } = node;

    if (model || modelAvatarAuthor) {
      groups.push(
        <span key="model" className={classes.footerGroup}>
          <ModelAvatar
            avatarAuthor={modelAvatarAuthor ?? null}
            presetLabel={model ?? "model"}
            size={12}
            className={classes.footerAvatar}
          />
          {model && (
            <span className={classes.modelLabel} title={model}>
              {model}
            </span>
          )}
        </span>,
      );
    }

    if (node.generationMs != null) {
      groups.push(
        <span key="gen" className={`${classes.footerGroup} ${classes.numeric}`}>
          {formatDuration(node.generationMs)}
        </span>,
      );
    }

    if (node.stepCount != null) {
      groups.push(
        <span
          key="steps"
          className={`${classes.footerGroup} ${classes.numeric}`}
          title="Tool rounds executed"
        >
          {node.stepCount} {node.stepCount === 1 ? "step" : "steps"}
        </span>,
      );
    }

    if (tokensTotal != null && tokensTotal > 0) {
      groups.push(
        <span
          key="tokens"
          className={`${classes.footerGroup} ${classes.numeric}`}
          title="Completion tokens"
        >
          {formatTokens(tokensTotal)} tok
        </span>,
      );
    }

    if (tokensPerSec != null && tokensPerSec > 0) {
      groups.push(
        <span
          key="tps"
          className={`${classes.footerGroup} ${classes.numeric}`}
          title="Tokens per second (averaged over the turn)"
        >
          {formatTokensPerSec(tokensPerSec)}
        </span>,
      );
    }
  }

  if (node.type === "memory") {
    const pid = memoryPointId(node);
    if (pid) {
      groups.push(
        <span key="pid" className={`${classes.footerGroup} ${classes.numeric}`} title={pid}>
          id {pid.slice(0, 8)}
        </span>,
      );
    }
  }

  if (node.timestamp != null) {
    groups.push(
      <span
        key="ts"
        className={classes.footerGroup}
        title={formatAbsolute(node.timestamp)}
      >
        {formatRelative(node.timestamp)}
      </span>,
    );
  }

  // Per-round breakdown — only shown for multi-round turns. Single-round
  // turns are fully described by the totals row above.
  const rounds =
    node.type === "assistant" && node.roundUsage && node.roundUsage.length > 1
      ? node.roundUsage
      : null;

  if (groups.length === 0 && !rounds) return null;

  // Interleave with ` · ` separators.
  const withSeps: ReactNode[] = [];
  groups.forEach((g, i) => {
    if (i > 0) {
      withSeps.push(
        <span key={`sep-${i}`} className={classes.footerSeparator}>
          ·
        </span>,
      );
    }
    withSeps.push(g);
  });

  return (
    <div className={classes.footerWrap}>
      {groups.length > 0 && <div className={classes.footer}>{withSeps}</div>}
      {rounds && (
        <ul className={classes.roundList} aria-label="Per-round usage">
          {rounds.map((r) => {
            const tps = r.ms > 0 ? (r.completionTokens / r.ms) * 1000 : 0;
            return (
              <li key={r.round} className={classes.round}>
                <span className={classes.roundLabel}>r{r.round}</span>
                <span className={classes.numeric}>{formatDuration(r.ms)}</span>
                <span className={classes.numeric}>
                  {formatTokens(r.completionTokens)} tok
                </span>
                {tps > 0 && (
                  <span className={classes.numeric}>
                    {formatTokensPerSec(tps)}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
