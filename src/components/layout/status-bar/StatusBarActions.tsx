import { useCallback } from "react";
import { ActionIcon, Group, Tooltip } from "@bonobo/ui";
import {
  IconBook2,
  IconCamera,
  IconDatabase,
  IconDownload,
  IconSettings,
} from "@tabler/icons-react";
import { useUIStore } from "../../../stores/uiStore.js";
import utilClasses from "../../../styles/utilities.module.css";
import classes from "./StatusBar.module.css";

export function StatusBarActions() {
  const toggleSettings = useUIStore((s) => s.toggleSettings);

  const openUpdater = useCallback(() => {
    window.dispatchEvent(new CustomEvent("ta:open-updater"));
  }, []);

  return (
    <Group gap={2} wrap="nowrap" className={classes.actionGroup}>
      <Tooltip label="Capture" withArrow>
        <ActionIcon
          variant="subtle"
          size="sm"
          color="gray"
          aria-label="Open capture overlay"
          onClick={() => useUIStore.getState().openCaptureOverlay()}
          className={utilClasses.fwBtn}
        >
          <IconCamera size={14} stroke={1.5} />
        </ActionIcon>
      </Tooltip>
      <Tooltip label="Resources" withArrow>
        <ActionIcon
          variant="subtle"
          size="sm"
          color="gray"
          aria-label="Resources"
          onClick={() => useUIStore.getState().toggleResources()}
          className={utilClasses.fwBtn}
        >
          <IconDatabase size={14} stroke={1.5} />
        </ActionIcon>
      </Tooltip>
      <Tooltip label="ik_llama.cpp Updates" withArrow>
        <ActionIcon variant="subtle" size="sm" color="gray" aria-label="Updates" onClick={openUpdater} className={utilClasses.fwBtn}>
          <IconDownload size={14} stroke={1.5} />
        </ActionIcon>
      </Tooltip>
      <Tooltip label="Settings" withArrow>
        <ActionIcon variant="subtle" size="sm" color="gray" aria-label="Settings" onClick={toggleSettings} className={utilClasses.fwBtn}>
          <IconSettings size={14} stroke={1.5} />
        </ActionIcon>
      </Tooltip>
      <Tooltip label="Component library" withArrow>
        <ActionIcon
          component="a"
          href="/components"
          target="_blank"
          rel="noopener noreferrer"
          variant="subtle"
          size="sm"
          color="gray"
          aria-label="Open component library"
          className={utilClasses.fwBtn}
        >
          <IconBook2 size={14} />
        </ActionIcon>
      </Tooltip>
    </Group>
  );
}
