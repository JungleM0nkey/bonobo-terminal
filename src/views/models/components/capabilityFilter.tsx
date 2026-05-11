import {
  PRESET_TAG_ORDER,
  type PresetTag,
} from "@bonobo/shared-schemas";
import { FacetRow } from "./FacetSidebar.js";
import { CapabilityIcon, TAG_LABEL } from "./capabilityBadge.js";
import { toggleInSet } from "./modelFilters.js";
import type { AppliedChip } from "./AppliedFiltersBar.js";

/** Section-body renderer for the Capabilities facet. Iterates the canonical
 *  `PRESET_TAG_ORDER`, skipping any tag with zero matches in the current
 *  dataset, and wires each row to a tinted icon that matches the chip the
 *  user sees on the result card. */
export function renderCapabilityRows({
  selected,
  available,
  setSelected,
}: {
  selected: Set<PresetTag>;
  available: Set<PresetTag>;
  setSelected: (next: Set<PresetTag>) => void;
}) {
  const visible = PRESET_TAG_ORDER.filter((t) => available.has(t));
  if (visible.length === 0) return null;
  return (
    <>
      {visible.map((t) => (
        <FacetRow
          key={t}
          label={TAG_LABEL[t]}
          checked={selected.has(t)}
          onChange={() => setSelected(toggleInSet(selected, t))}
          leftIcon={<CapabilityIcon tag={t} />}
        />
      ))}
    </>
  );
}

/** Build chips for the applied-filters bar from the selected capability set.
 *  Each chip carries the tinted capability icon as its leading visual so
 *  the chip and the corresponding sidebar row look the same. */
export function capabilityChips(
  selected: Set<PresetTag>,
  setSelected: (next: Set<PresetTag>) => void,
): AppliedChip[] {
  const chips: AppliedChip[] = [];
  for (const t of PRESET_TAG_ORDER) {
    if (!selected.has(t)) continue;
    chips.push({
      key: `c:${t}`,
      label: TAG_LABEL[t],
      // The chip bar expects an Icon component (size/stroke props). Wrap
      // the tinted badge in a stub component so the tone carries through.
      icon: () => <CapabilityIcon tag={t} />,
      onRemove: () => setSelected(toggleInSet(selected, t)),
    });
  }
  return chips;
}
