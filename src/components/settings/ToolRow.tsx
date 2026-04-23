import { SquareToggle } from "@bonobo/ui";
import { IconLock } from "@tabler/icons-react";
import classes from "./ToolRow.module.css";

type Availability = "always" | "triggered" | "conditional" | "discoverable";

export interface EnrichedTool {
  name: string;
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
}

interface ToolRowProps {
  tool: EnrichedTool;
  activeTriggers: string[];
  onClick: (tool: EnrichedTool) => void;
  onToggleEnable: (tool: EnrichedTool, nextEnabled: boolean) => void;
  isPending: boolean;
  toggleErrors?: Map<string, string>;
}

const RISK_LABELS: Record<EnrichedTool["riskTier"], string> = {
  read: "R",
  write: "W",
  execute: "X",
  destructive: "D",
};

const AVAIL_LABELS: Record<string, string> = {
  always: "always",
  triggered: "triggered",
  conditional: "cond.",
  discoverable: "disc.",
};

export function ToolRow({ tool, activeTriggers, onClick, onToggleEnable, isPending, toggleErrors }: ToolRowProps) {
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

  return (
    <div className={classes.row} onClick={handleRowClick} style={isPending ? { opacity: 0.6 } : undefined}>
      <div className={classes.nameCell}>
        <span className={classes.name}>{tool.name}</span>
        <span className={classes.description}>{tool.description}</span>
      </div>

      <div className={classes.badges}>
        <span className={classes.categoryBadge}>{tool.categoryLabel}</span>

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
