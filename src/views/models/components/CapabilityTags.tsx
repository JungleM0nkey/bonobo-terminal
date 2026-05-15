import type { PresetTag } from "../../../components/settings/models/modelPanelTypes.js";
import { CapabilityIcon } from "./capabilityBadge.js";
import classes from "./CapabilityTags.module.css";

/** Inline cluster of capability icons. Pure layout shell — the icon /
 *  tone / label tables live in `capabilityBadge.tsx`. */
export function CapabilityTags({ tags }: { tags: PresetTag[] }) {
  if (tags.length === 0) return null;
  return (
    <span className={classes.row}>
      {tags.map((t) => (
        <CapabilityIcon key={t} tag={t} />
      ))}
    </span>
  );
}
