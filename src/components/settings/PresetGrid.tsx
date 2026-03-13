import { Tooltip } from "@mantine/core";
import type { ModelPreset } from "./modelPanelTypes";
import { chipLabel } from "./modelPanelTypes";
import classes from "./ModelPanel.module.css";

interface PresetGridProps {
  presets: ModelPreset[];
  activePresetId: string | null;
  disabled: boolean;
  /** Extra per-preset disable check (e.g. remote offline). */
  isPresetDisabled?: (preset: ModelPreset, isActive: boolean) => boolean;
  onSelect: (presetId: string) => void;
}

export function PresetGrid({
  presets,
  activePresetId,
  disabled,
  isPresetDisabled,
  onSelect,
}: PresetGridProps) {
  return (
    <div className={classes.presetGrid}>
      {presets.map((p) => {
        const chip = chipLabel(p);
        const isActive = p.id === activePresetId;
        const isDisabled = disabled || (isPresetDisabled?.(p, isActive) ?? false);
        return (
          <Tooltip key={p.id} label={p.description} position="bottom" withArrow>
            <button
              type="button"
              className={classes.presetChip}
              data-active={isActive || undefined}
              data-disabled={isDisabled || undefined}
              onClick={() => !isDisabled && onSelect(p.id)}
            >
              <span className={classes.presetName}>{chip.name}</span>
              {chip.detail && <span className={classes.presetDetail}>{chip.detail}</span>}
            </button>
          </Tooltip>
        );
      })}
    </div>
  );
}
