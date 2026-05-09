import { useMemo } from "react";
import { Group } from "@bonobo/ui";
import { useUIStore } from "../../../stores/uiStore.js";
import { getActiveGroups } from "../../../utils/toolGroups";
import { StatusPill } from "./StatusPill";

export function ToolGroupsPills() {
  const activeTools = useUIStore((s) => s.activeTools);
  const presetIsRemote = useUIStore((s) => s.presetIsRemote);
  const groups = useMemo(() => getActiveGroups(activeTools), [activeTools]);
  if (presetIsRemote) return null;
  if (groups.length === 0) return null;
  return (
    <Group gap={8}>
      {groups.map((g) => (
        <StatusPill key={g.label} color={g.color} tooltip={`${g.count} tool${g.count > 1 ? "s" : ""}`}>
          {g.label}
        </StatusPill>
      ))}
    </Group>
  );
}
