import { Select, type ComboboxItem } from "@mantine/core";
import type { ModelPreset } from "./modelPanelTypes";
import classes from "./ModelPanel.module.css";

interface PresetSelectProps {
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
}: PresetSelectProps) {
  const data: ComboboxItem[] = presets.map((p) => {
    const isActive = p.id === activePresetId;
    return {
      value: p.id,
      label: p.label,
      disabled: isPresetDisabled?.(p, isActive) ?? false,
    };
  });

  return (
    <Select
      data={data}
      value={activePresetId}
      onChange={(val) => val && onSelect(val)}
      disabled={disabled}
      allowDeselect={false}
      classNames={{
        input: classes.selectInput,
        dropdown: classes.selectDropdown,
        option: classes.selectOption,
      }}
      renderOption={({ option, checked }) => {
        const preset = presets.find((p) => p.id === option.value);
        return (
          <div className={classes.selectOptionInner} data-active={checked || undefined}>
            <span className={classes.selectOptionLabel}>{option.label}</span>
            {preset && (
              <span className={classes.selectOptionDesc}>{preset.description}</span>
            )}
          </div>
        );
      }}
    />
  );
}
