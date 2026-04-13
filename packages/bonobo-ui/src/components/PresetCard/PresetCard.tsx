import { Tooltip } from "@mantine/core";
import {
  IconBulb,
  IconBraces,
  IconRoute,
  IconTool,
  IconRobot,
  IconShieldOff,
  IconHexagons,
  IconEye,
  IconCheck,
} from "@tabler/icons-react";
import type { ModelPreset, PresetTag } from "../../types/modelPreset";
import { extractTags, formatContext, extractSpeed, formatModelFileSize } from "../../types/modelPreset";
import classes from "./ModelPanel.module.css";

const TAG_META: Record<PresetTag, { cls: string; icon: React.ReactNode }> = {
  thinking: { cls: classes.tagThinking, icon: <IconBulb size={11} stroke={2} /> },
  coding: { cls: classes.tagCoding, icon: <IconBraces size={11} stroke={2} /> },
  reasoning: { cls: classes.tagReasoning, icon: <IconRoute size={11} stroke={2} /> },
  "tool use": { cls: classes.tagToolUse, icon: <IconTool size={11} stroke={2} /> },
  agentic: { cls: classes.tagAgentic, icon: <IconRobot size={11} stroke={2} /> },
  uncensored: { cls: classes.tagUncensored, icon: <IconShieldOff size={11} stroke={2} /> },
  moe: { cls: classes.tagMoe, icon: <IconHexagons size={11} stroke={2} /> },
  vision: { cls: classes.tagVision, icon: <IconEye size={11} stroke={2} /> },
};

export interface PresetCardProps {
  preset: ModelPreset;
  mode: "local" | "remote";
  isActive: boolean;
  isLoading: boolean;
  disabled: boolean;
  llamaStatus?: string;
  measuredSpeed?: number;
  onSelect: (presetId: string) => void;
}

export function PresetCard({
  preset,
  mode,
  isActive,
  isLoading,
  disabled,
  llamaStatus,
  measuredSpeed,
  onSelect,
}: PresetCardProps) {
  const tags = extractTags(preset);
  const ctx = formatContext(preset.contextSize);

  // Local-specific values
  const staticSpeed = mode === "local" ? extractSpeed(preset.description) : null;
  const fileSize = mode === "local" ? formatModelFileSize(preset.modelFileSize) : null;
  const displaySpeed = mode === "local" && isActive && measuredSpeed
    ? `${measuredSpeed} t/s`
    : staticSpeed;

  // Remote-specific values
  const cost = mode === "remote" && preset.pricing
    ? `$${preset.pricing.inputPerMillion}/$${preset.pricing.outputPerMillion} per M`
    : null;

  // Phase text for loading state
  const phaseText = isLoading
    ? llamaStatus === "stopping"
      ? "Stopping previous model..."
      : llamaStatus === "starting"
        ? "Loading model..."
        : "Switching..."
    : null;

  return (
    <button
      type="button"
      className={classes.presetItem}
      data-active={isActive || undefined}
      data-loading={isLoading || undefined}
      disabled={disabled}
      onClick={() => onSelect(preset.id)}
    >
      <span className={classes.presetInfo}>
        <span className={classes.presetHeader}>
          {mode === "local" ? (
            <span className={classes.presetNameRow}>
              <span className={classes.presetName}>{preset.label}</span>
              {isActive && llamaStatus === "running" && (
                <span className={classes.activeBadge}><IconCheck size={9} stroke={2.5} /> Active</span>
              )}
              {fileSize && <span className={classes.presetFileSize}>{fileSize}</span>}
            </span>
          ) : (
            <span className={classes.presetName}>{preset.label}</span>
          )}
          <span className={classes.presetMeta}>
            {displaySpeed && <span className={classes.presetSpeed}>{displaySpeed}</span>}
            {cost && (
              <Tooltip label="Input / Output per million tokens" openDelay={400}>
                <span className={classes.presetCost}>{cost}</span>
              </Tooltip>
            )}
            {ctx && <span className={classes.presetCtx}>{ctx}</span>}
          </span>
        </span>

        {phaseText
          ? <span className={classes.presetPhase}>{phaseText}</span>
          : preset.briefDescription && <span className={classes.presetDesc}>{preset.briefDescription}</span>}

        {mode === "remote" ? (
          <span className={classes.presetBottomRow}>
            {tags.length > 0 && (
              <span className={classes.presetTags}>
                {tags.map((t) => (
                  <Tooltip key={t} label={t} position="top" withArrow openDelay={300}>
                    <span className={TAG_META[t].cls}>{TAG_META[t].icon}</span>
                  </Tooltip>
                ))}
              </span>
            )}
            <span className={classes.presetProvider}>{preset.provider}</span>
          </span>
        ) : (
          tags.length > 0 && (
            <span className={classes.presetTags}>
              {tags.map((t) => (
                <Tooltip key={t} label={t} position="top" withArrow openDelay={300}>
                  <span className={TAG_META[t].cls}>{TAG_META[t].icon}</span>
                </Tooltip>
              ))}
            </span>
          )
        )}
      </span>
      {isLoading && <span className={classes.presetLoadingBar} />}
    </button>
  );
}
