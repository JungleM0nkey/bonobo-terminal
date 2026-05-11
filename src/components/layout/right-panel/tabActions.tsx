import type { ReactNode, RefObject } from "react";
import { ActionIcon, Tooltip } from "@bonobo/ui";
import {
  IconFileDownload,
  IconFolderShare,
  IconPlus,
  IconRefresh,
  IconTrash,
  IconUpload,
  IconX,
} from "@tabler/icons-react";
import type { ScreenshotsRefHandle } from "../../screenshots/ScreenshotsView";
import classes from "../../../styles/utilities.module.css";

export interface TabActionsContext {
  // Counts gate destructive actions (disabled when 0).
  screenshotCount: number;
  downloadCount: number;
  // Imperative handles into lazy-mounted tab views.
  screenshotsRefreshRef: RefObject<(() => void) | null>;
  screenshotsHandleRef: RefObject<ScreenshotsRefHandle | null>;
  kbUploadRef: RefObject<(() => void) | null>;
  projectsCreateRef: RefObject<(() => void) | null>;
  skillsRescanRef: RefObject<(() => void) | null>;
  // Modal openers — the modals themselves live in ../modals/.
  setDeleteAllScreenshotsOpen: (v: boolean) => void;
  setClearAllDownloadsOpen: (v: boolean) => void;
  setAddDownloadOpen: (v: boolean) => void;
}

type TabActionRenderer = (ctx: TabActionsContext) => ReactNode;

const REGISTRY: Record<string, TabActionRenderer> = {
  screenshots: (ctx) => (
    <>
      <Tooltip label="Delete all screenshots">
        <ActionIcon variant="subtle" size="sm" color="orange" aria-label="Delete all screenshots" disabled={ctx.screenshotCount === 0} onClick={() => ctx.setDeleteAllScreenshotsOpen(true)} className={classes.fwBtn}>
          <IconTrash size={15} stroke={1.5} />
        </ActionIcon>
      </Tooltip>
      <Tooltip label="Refresh screenshots">
        <ActionIcon variant="subtle" size="sm" color="teal" aria-label="Refresh screenshots" onClick={() => ctx.screenshotsRefreshRef.current?.()} className={classes.fwBtn}>
          <IconRefresh size={15} stroke={1.5} />
        </ActionIcon>
      </Tooltip>
      <Tooltip label="Export all to folder">
        <ActionIcon variant="subtle" size="sm" color="teal" aria-label="Export all screenshots" onClick={() => ctx.screenshotsHandleRef.current?.exportAll()} className={classes.fwBtn}>
          <IconFolderShare size={15} stroke={1.5} />
        </ActionIcon>
      </Tooltip>
    </>
  ),
  downloads: (ctx) => (
    <>
      <Tooltip label="Clear all downloads">
        <ActionIcon variant="subtle" size="sm" color="orange" aria-label="Clear all downloads" disabled={ctx.downloadCount === 0} onClick={() => ctx.setClearAllDownloadsOpen(true)} className={classes.fwBtn}>
          <IconX size={15} stroke={1.5} />
        </ActionIcon>
      </Tooltip>
      <Tooltip label="Add download">
        <ActionIcon variant="subtle" size="sm" color="cyan" aria-label="Add download" onClick={() => ctx.setAddDownloadOpen(true)} className={classes.fwBtn}>
          <IconFileDownload size={15} stroke={1.5} />
        </ActionIcon>
      </Tooltip>
    </>
  ),
  kb: (ctx) => (
    <Tooltip label="Upload document">
      <ActionIcon variant="subtle" size="sm" color="teal" aria-label="Upload document" onClick={() => ctx.kbUploadRef.current?.()} className={classes.fwBtn}>
        <IconUpload size={15} stroke={1.5} />
      </ActionIcon>
    </Tooltip>
  ),
  projects: (ctx) => (
    <Tooltip label="New project">
      <ActionIcon variant="subtle" size="sm" color="cyan" aria-label="New project" onClick={() => ctx.projectsCreateRef.current?.()} className={classes.fwBtn}>
        <IconPlus size={15} stroke={1.5} />
      </ActionIcon>
    </Tooltip>
  ),
  skills: (ctx) => (
    <Tooltip label="Rescan skills directories">
      <ActionIcon variant="subtle" size="sm" color="teal" aria-label="Rescan skills" onClick={() => ctx.skillsRescanRef.current?.()} className={classes.fwBtn}>
        <IconRefresh size={15} stroke={1.5} />
      </ActionIcon>
    </Tooltip>
  ),
};

export function renderTabActions(activeTab: string, ctx: TabActionsContext): ReactNode {
  return REGISTRY[activeTab]?.(ctx) ?? null;
}
