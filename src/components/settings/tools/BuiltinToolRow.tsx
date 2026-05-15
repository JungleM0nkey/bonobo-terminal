import { SquareToggle } from "@bonobo/ui";
import { IconLock } from "@tabler/icons-react";
import { TreeServiceRow } from "../shared/TreeServiceRow.js";
import { AVAIL_LABELS } from "./toolLabels.js";
import { displayLabel } from "../../../utils/displayLabel.js";
import { CATEGORY_ICON, DefaultCategoryIcon } from "./categoryIcons.js";
import type { EnrichedTool } from "./types.js";
import classes from "./BuiltinToolRow.module.css";

interface BuiltinToolRowProps {
  tool: EnrichedTool;
  activeTriggers: string[];
  onClick: (tool: EnrichedTool) => void;
  onToggleEnable: (tool: EnrichedTool, nextEnabled: boolean) => void;
  isPending: boolean;
  toggleErrors?: Map<string, string>;
  /** Optional bottom slot for category-specific extras (e.g. VideoModelSelector
   *  under generate_video). Rendered after the schema button in the body. */
  extraBody?: React.ReactNode;
}

const RISK_LABEL: Record<EnrichedTool["riskTier"], string> = {
  read: "R",
  write: "W",
  execute: "X",
  destructive: "D",
};

const RISK_TONE: Record<EnrichedTool["riskTier"], "green" | "blue" | "yellow" | "red"> = {
  read: "green",
  write: "blue",
  execute: "yellow",
  destructive: "red",
};

export function BuiltinToolRow({
  tool,
  activeTriggers,
  onClick,
  onToggleEnable,
  isPending,
  toggleErrors,
  extraBody,
}: BuiltinToolRowProps) {
  const Icon = CATEGORY_ICON[tool.category] ?? DefaultCategoryIcon;
  const isTriggerActive = tool.triggerKeywords.some((kw) => activeTriggers.includes(kw));
  const error = toggleErrors?.get(tool.name);
  const friendlyTitle = displayLabel(undefined, tool);

  // Leading chips (before the label) — describe what this tool IS:
  //  - risk tier (always)
  //  - active trigger (only when matching the current chat)
  // Inactive triggers are surfaced inside the expand body to keep the 28px
  // header uncluttered.
  const leadingChips: { key: string; text: string; tone: "green" | "blue" | "yellow" | "red" | "cyan"; title?: string }[] = [
    {
      key: "risk",
      text: RISK_LABEL[tool.riskTier],
      tone: RISK_TONE[tool.riskTier],
      title: `Risk tier: ${tool.riskTier}`,
    },
  ];
  if (isTriggerActive) {
    leadingChips.push({
      key: "trigger",
      text: tool.triggerKeywords[0],
      tone: "cyan",
      title: "Trigger keyword active in this chat",
    });
  }

  const trailingActions = tool.toggleable ? (
    <>
      <SquareToggle
        size="sm"
        checked={tool.enabled}
        onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
          onToggleEnable(tool, e.currentTarget.checked)
        }
      />
      {error && <span className={classes.toggleError}>{error}</span>}
    </>
  ) : (
    <IconLock size={11} className={classes.lockIcon} />
  );

  return (
    <TreeServiceRow
      icon={<Icon size={12} />}
      label={tool.name}
      leadingChips={leadingChips}
      trailingActions={trailingActions}
      variant="divider"
    >
      <div
        className={classes.body}
        style={isPending ? { opacity: 0.6 } : undefined}
      >
        {friendlyTitle !== tool.name && (
          <div className={classes.title}>{friendlyTitle}</div>
        )}
        <div className={classes.description}>{tool.description}</div>

        <div className={classes.badgeRow}>
          {tool.deprecated && (
            <span className={`${classes.badge} ${classes.badgeDeprecated}`}>deprecated</span>
          )}
          {tool.annotations?.readOnlyHint === true && (
            <span className={classes.badge}>read-only</span>
          )}
          {tool.annotations?.destructiveHint === true && (
            <span className={`${classes.badge} ${classes.badgeDanger}`}>destructive</span>
          )}
          {tool.annotations?.idempotentHint === true && (
            <span className={classes.badge}>idempotent</span>
          )}
          {tool.annotations?.openWorldHint === true && (
            <span className={classes.badge}>open-world</span>
          )}
          {tool.availability !== "triggered" && (
            <span className={classes.badge}>{AVAIL_LABELS[tool.availability]}</span>
          )}
          {tool.triggerKeywords.length > 0 && !isTriggerActive && (
            <span
              className={`${classes.badge} ${classes.badgeTrigger}`}
              title="Trigger keyword (inactive in this chat)"
            >
              {tool.triggerKeywords[0]}
            </span>
          )}
          {tool.estimatedTokens > 0 && (
            <span
              className={classes.tokenCost}
              title="Tokens consumed when this tool's definition is injected into context"
            >
              ~{tool.estimatedTokens} tok
            </span>
          )}
        </div>

        <button
          type="button"
          className={classes.schemaButton}
          onClick={() => onClick(tool)}
        >
          View schema
        </button>

        {extraBody}
      </div>
    </TreeServiceRow>
  );
}
