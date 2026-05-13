import { SquareToggle } from "@bonobo/ui";
import { IconLock, IconChevronRight } from "@tabler/icons-react";
import { AVAIL_LABELS } from "./toolLabels.js";
import { displayLabel } from "../../../utils/displayLabel.js";
import classes from "./ToolRow.module.css";

type Availability = "always" | "triggered" | "conditional" | "discoverable";

export interface ToolAnnotations {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
  [key: string]: unknown;
}

export interface EnrichedTool {
  name: string;
  title?: string;
  description: string;
  riskTier: "read" | "write" | "execute" | "destructive";
  category: string;
  categoryLabel: string;
  triggerKeywords: string[];
  availability: Availability;
  inputSchema: Record<string, unknown>;
  estimatedTokens: number;
  enabled: boolean;
  toggleable: boolean;
  deprecated?: boolean;
  annotations?: ToolAnnotations;
}

interface ToolRowProps {
  tool: EnrichedTool;
  activeTriggers: string[];
  onClick: (tool: EnrichedTool) => void;
  onToggleEnable: (tool: EnrichedTool, nextEnabled: boolean) => void;
  isPending: boolean;
  toggleErrors?: Map<string, string>;
  dimmed?: boolean;
  /** When true, render a left-edge chevron that toggles the row's sub-row. */
  expandable?: boolean;
  expanded?: boolean;
  onToggleExpand?: () => void;
}

const RISK_LABELS: Record<EnrichedTool["riskTier"], string> = {
  read: "R",
  write: "W",
  execute: "X",
  destructive: "D",
};

export function ToolRow({ tool, activeTriggers, onClick, onToggleEnable, isPending, toggleErrors, dimmed, expandable, expanded, onToggleExpand }: ToolRowProps) {
  const isTriggerActive = tool.triggerKeywords.some((kw) => activeTriggers.includes(kw));
  const error = toggleErrors?.get(tool.name);

  const handleRowClick = () => {
    onClick(tool);
  };

  const handleToggleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    e.stopPropagation();
    onToggleEnable(tool, !tool.enabled);
  };

  const handleToggleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
  };

  const handleExpandClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    onToggleExpand?.();
  };

  return (
    <div
      className={classes.row}
      onClick={handleRowClick}
      style={{ ...(isPending ? { opacity: 0.6 } : undefined), ...(dimmed ? { opacity: 0.5 } : undefined) }}
    >
      {expandable && (
        <button
          type="button"
          className={classes.expandBtn}
          onClick={handleExpandClick}
          aria-label={expanded ? "Collapse" : "Expand"}
          aria-expanded={expanded || false}
        >
          <IconChevronRight
            size={12}
            className={classes.expandChevron}
            data-open={expanded || undefined}
          />
        </button>
      )}
      <div className={classes.nameCell}>
        <span className={classes.title}>{displayLabel(undefined, tool)}</span>
        <span className={classes.name}>{tool.name}</span>
        <span className={classes.description}>{tool.description}</span>
        {tool.annotations && (
          <div className={classes.annotationBadges}>
            {tool.annotations.readOnlyHint === true && (
              <span className={classes.badgeRO}>RO</span>
            )}
            {tool.annotations.destructiveHint === true && (
              <span className={classes.badgeDestructive}>destructive</span>
            )}
            {tool.annotations.idempotentHint === true && (
              <span className={classes.badgeIdempotent}>idempotent</span>
            )}
            {tool.annotations.openWorldHint === true && (
              <span className={classes.badgeOpenWorld}>open-world</span>
            )}
          </div>
        )}
      </div>

      <div className={classes.badges}>
        <span className={`${classes.riskBadge} ${classes[`risk${tool.riskTier.charAt(0).toUpperCase() + tool.riskTier.slice(1)}`]}`}>
          {RISK_LABELS[tool.riskTier]}
        </span>

        {tool.triggerKeywords.length > 0 && (
          <span className={`${classes.triggerBadge} ${isTriggerActive ? classes.triggerActive : ""}`} data-active={isTriggerActive || undefined}>
            {tool.triggerKeywords[0]}
          </span>
        )}

        {tool.availability !== "triggered" && (
          <span className={classes.availBadge}>{AVAIL_LABELS[tool.availability]}</span>
        )}

        {tool.estimatedTokens > 0 && (
          <span className={classes.tokenCost} title={`~${tool.estimatedTokens} tokens consumed when this tool's definition is injected into context`}>
            ~{tool.estimatedTokens} tok
          </span>
        )}
      </div>

      <div className={classes.toggleZone} onClick={handleToggleClick}>
        {tool.toggleable ? (
          <>
            <SquareToggle
              size="sm"
              checked={tool.enabled}
              onChange={handleToggleChange}
            />
            {error && <span className={classes.toggleError}>{error}</span>}
          </>
        ) : (
          <IconLock size={11} className={classes.lockIcon} />
        )}
      </div>
    </div>
  );
}
