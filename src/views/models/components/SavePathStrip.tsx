import { useEffect, useState, type ReactNode } from "react";
import { ActionIcon, Tooltip } from "@bonobo/ui";
import { IconFolderOpen } from "@tabler/icons-react";
import {
  getPathsStatusShared,
  invalidatePathsCache,
  type PathsStatus,
} from "../../../services/systemPathsApi.js";
import { SavePathModal } from "./SavePathModal.js";
import classes from "./SavePathStrip.module.css";

/**
 * Compact strip shown at the top of each Models sub-tab body — surfaces the
 * current on-disk location for model downloads and, when the value isn't
 * env-pinned, an ActionIcon that opens `SavePathModal`.
 */
export function SavePathStrip({ rightSlot }: { rightSlot?: ReactNode } = {}) {
  const [paths, setPaths] = useState<PathsStatus | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getPathsStatusShared()
      .then((p) => { if (!cancelled) setPaths(p); })
      .catch(() => { /* silent — non-fatal: just don't render the strip */ });
    return () => { cancelled = true; };
  }, []);

  if (!paths) return null;

  const sourceLabel =
    paths.modelsDirSource === "env"
      ? " (pinned by MODELS_DIR env var)"
      : "";

  return (
    <>
      <div className={classes.strip}>
        <code className={classes.path} title={paths.modelsDir}>{paths.modelsDir}</code>
        <span className={classes.source}>{sourceLabel}</span>
        {!paths.modelsDirLocked && (
          <Tooltip label="Change save path" position="top">
            <ActionIcon
              variant="subtle"
              size="sm"
              aria-label="Change save path"
              onClick={() => setModalOpen(true)}
            >
              <IconFolderOpen size={14} />
            </ActionIcon>
          </Tooltip>
        )}
        {rightSlot}
      </div>
      <SavePathModal
        opened={modalOpen}
        initialPath={paths.modelsDir}
        onClose={() => setModalOpen(false)}
        onSaved={(next) => {
          setPaths(next);
          invalidatePathsCache(next);
          setModalOpen(false);
        }}
      />
    </>
  );
}
