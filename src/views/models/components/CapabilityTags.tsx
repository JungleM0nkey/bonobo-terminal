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
import type { ReactNode } from "react";
import type { PresetTag } from "../../../components/settings/models/modelPanelTypes.js";
import classes from "./CapabilityTags.module.css";

/** Icon + tone mapping mirrors components/shared/LocalModelCard.tsx so HF
 *  search/detail surfaces show the same capability pills as installed-preset
 *  cards. Keep these tables in sync if the local card map ever changes. */
const TAG_ICON: Record<PresetTag, ReactNode> = {
  thinking: <IconBrain size={11} stroke={1.6} />,
  coding: <IconCode size={11} stroke={1.6} />,
  reasoning: <IconBulb size={11} stroke={1.6} />,
  "tool use": <IconTool size={11} stroke={1.6} />,
  agentic: <IconRobot size={11} stroke={1.6} />,
  uncensored: <IconExclamationCircle size={11} stroke={1.6} />,
  moe: <IconLayersIntersect size={11} stroke={1.6} />,
  vision: <IconEye size={11} stroke={1.6} />,
};

const TAG_TONE: Record<PresetTag, string> = {
  thinking: "violet",
  coding: "green",
  reasoning: "orange",
  "tool use": "cyan",
  agentic: "pink",
  uncensored: "red",
  moe: "yellow",
  vision: "teal",
};

interface Props {
  tags: PresetTag[];
}

export function CapabilityTags({ tags }: Props) {
  if (tags.length === 0) return null;
  return (
    <span className={classes.row}>
      {tags.map((t) => (
        <span
          key={t}
          className={classes.tag}
          data-tone={TAG_TONE[t]}
          title={t}
        >
          {TAG_ICON[t]}
        </span>
      ))}
    </span>
  );
}
