import { forwardRef, type ReactNode } from "react";
import {
  IconBrain,
  IconBulb,
  IconCode,
  IconExclamationCircle,
  IconEye,
  IconLayersIntersect,
  IconRobot,
  IconTool,
} from "@tabler/icons-react";
import {
  PRESET_TAG_ORDER,
  capabilitiesToTags,
  type ModelCapabilities,
  type PresetTag,
} from "@bonobo/shared-schemas";
import classes from "./capabilityBadge.module.css";

/**
 * Capability presentation map — icon + tone keyed by `PresetTag`. Mirrors
 * the table in `components/shared/LocalModelCard.tsx` and
 * `components/CapabilityTags.tsx` so a "thinking" capability looks the
 * same wherever it appears (card badge, detail window, filter sidebar).
 * Single source of truth; keep in sync if the canonical card map changes.
 */
const ICON_FACTORY: Record<PresetTag, (props: { size?: number; stroke?: number }) => ReactNode> = {
  thinking: (p) => <IconBrain size={p.size ?? 11} stroke={p.stroke ?? 1.6} />,
  coding: (p) => <IconCode size={p.size ?? 11} stroke={p.stroke ?? 1.6} />,
  reasoning: (p) => <IconBulb size={p.size ?? 11} stroke={p.stroke ?? 1.6} />,
  "tool use": (p) => <IconTool size={p.size ?? 11} stroke={p.stroke ?? 1.6} />,
  agentic: (p) => <IconRobot size={p.size ?? 11} stroke={p.stroke ?? 1.6} />,
  uncensored: (p) => <IconExclamationCircle size={p.size ?? 11} stroke={p.stroke ?? 1.6} />,
  moe: (p) => <IconLayersIntersect size={p.size ?? 11} stroke={p.stroke ?? 1.6} />,
  vision: (p) => <IconEye size={p.size ?? 11} stroke={p.stroke ?? 1.6} />,
};

export const TAG_TONE: Record<PresetTag, string> = {
  thinking: "violet",
  coding: "green",
  reasoning: "orange",
  "tool use": "cyan",
  agentic: "pink",
  uncensored: "red",
  moe: "yellow",
  vision: "teal",
};

export const TAG_LABEL: Record<PresetTag, string> = {
  thinking: "Thinking",
  coding: "Coding",
  reasoning: "Reasoning",
  "tool use": "Tool calling",
  agentic: "Agentic",
  uncensored: "Uncensored",
  moe: "MoE",
  vision: "Vision",
};

/** Render the tinted icon for a tag — used in sidebar facet rows as the
 *  visual anchor that links a checkbox to the badge shown on cards.
 *  Forwards refs so callers can use it as a `<Tooltip>` target without an
 *  extra wrapping `<span>`. */
export const CapabilityIcon = forwardRef<
  HTMLSpanElement,
  { tag: PresetTag; size?: number }
>(function CapabilityIcon({ tag, size = 11 }, ref) {
  return (
    <span
      ref={ref}
      className={classes.icon}
      data-tone={TAG_TONE[tag]}
      aria-hidden="true"
    >
      {ICON_FACTORY[tag]({ size })}
    </span>
  );
});

/** Convert a row's structured capabilities → the Set of tags it exposes —
 *  used by tab views to compute the union of caps present across all items
 *  so the sidebar can hide capabilities with zero matches. */
export function capsAsTagSet(caps: ModelCapabilities): Set<PresetTag> {
  return new Set(capabilitiesToTags(caps));
}

/** The canonical ordered list of capability tags, exposed for callers that
 *  want to iterate (e.g. building section bodies). */
export { PRESET_TAG_ORDER };
