/**
 * Single source of truth for the per-category icon used by the built-in
 * tools tree. Both BuiltinCategorySection (in the section header) and
 * BuiltinToolRow (in the row's icon slot) consume this map; defining it
 * once keeps the two views in lockstep.
 */

import {
  IconCode,
  IconTerminal2,
  IconFileText,
  IconBrain,
  IconWorld,
  IconPhoto,
  IconServer2,
  IconSettings,
  IconRobot,
  IconTool,
} from "@tabler/icons-react";

export const CATEGORY_ICON: Record<string, typeof IconTool> = {
  shell: IconTerminal2,
  file_io: IconFileText,
  code_search: IconCode,
  web: IconWorld,
  memory: IconBrain,
  media: IconPhoto,
  ssh: IconServer2,
  system: IconSettings,
  mcp_agents: IconRobot,
  meta: IconTool,
};

export { IconTool as DefaultCategoryIcon };
