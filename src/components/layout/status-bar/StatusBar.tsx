import { Group } from "@bonobo/ui";
import { useUpdateCheck } from "./useUpdateCheck";
import { ModelStatusPill } from "./ModelStatusPill";
import { StreamingPill } from "./StreamingPill";
import { SmartCtxPill } from "./SmartCtxPill";
import { ToolGroupsPills } from "./ToolGroupsPills";
import { ContextStats } from "./ContextStats";
import { VramIndicator } from "./VramIndicator";
import { StatusBarActions } from "./StatusBarActions";
import classes from "./StatusBar.module.css";

export function StatusBar() {
  // Boot-time check that fires `ta:update-available` for the right-panel
  // toast. Lives here so the StatusBar is the single source of "boot
  // signals" surfaced in the footer.
  useUpdateCheck();

  return (
    <Group gap="md" align="center" className={classes.root}>
      <ModelStatusPill />
      <StreamingPill />
      <SmartCtxPill />
      <ToolGroupsPills />
      <span className={classes.sep} />
      <ContextStats />
      <VramIndicator />
      <StatusBarActions />
    </Group>
  );
}
