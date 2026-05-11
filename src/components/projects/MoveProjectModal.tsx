/**
 * MoveProjectModal — re-anchor a project to a new working directory.
 *
 * Two modes (controlled by the "Also move on-disk directory" toggle):
 *   - Off (default): tracked files keep their absolute paths; relative paths
 *     are recomputed against the new cwd. Destination is auto-created if it
 *     doesn't exist on disk.
 *   - On: backend `mv`s the old cwd to the new one and updates the DB. The
 *     destination MUST NOT exist; the source MUST exist.
 *
 * Opens from two affordances on `ProjectDetail`:
 *   - Clicking the cwd path text
 *   - The "Move" button in the header action row
 */

import { useCallback, useEffect, useState } from "react";
import { Button, Modal, SquareToggle, Text, notify } from "@bonobo/ui";
import { DirectoryPicker } from "../shared/DirectoryPicker";
import { moveProjectCwd } from "../../services/projectApi";
import type { ProjectSummary } from "../../services/projectApi";
import classes from "./MoveProjectModal.module.css";

interface Props {
  project: ProjectSummary;
  opened: boolean;
  onClose: () => void;
  /** Called after a successful move so the caller can refresh lists. */
  onMoved: () => void;
}

export function MoveProjectModal({ project, opened, onClose, onMoved }: Props) {
  const [cwd, setCwd] = useState(project.cwd);
  const [moveDirectory, setMoveDirectory] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Reset state whenever the modal opens for a different project.
  useEffect(() => {
    if (opened) {
      setCwd(project.cwd);
      setMoveDirectory(false);
      setError(null);
    }
  }, [opened, project.cwd, project.id]);

  const handleClose = useCallback(() => {
    if (loading) return;
    onClose();
  }, [loading, onClose]);

  const trimmedCwd = cwd.trim();
  const canSubmit = trimmedCwd.length > 0 && trimmedCwd !== project.cwd && !loading;

  const handleSubmit = useCallback(async () => {
    if (!canSubmit) return;
    setLoading(true);
    setError(null);
    try {
      await moveProjectCwd(project.id, trimmedCwd, moveDirectory);
      notify({
        title: "Project moved",
        message: moveDirectory
          ? `Directory moved and re-anchored to ${trimmedCwd}.`
          : `Re-anchored to ${trimmedCwd}.`,
        color: "teal",
        autoClose: 3000,
      });
      onMoved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [canSubmit, project.id, trimmedCwd, moveDirectory, onMoved, onClose]);

  if (!opened) return null;

  const fileCount = project.fileCount;
  const summaryRows: string[] = [];
  if (trimmedCwd && trimmedCwd !== project.cwd) {
    summaryRows.push(
      fileCount === 0
        ? "No tracked files yet — only the cwd record will be updated."
        : `${fileCount} tracked file${fileCount === 1 ? "" : "s"} will be re-anchored to the new cwd.`,
    );
    if (moveDirectory) {
      summaryRows.push("On-disk directory will be moved via `mv` (destination must not already exist).");
    } else {
      summaryRows.push("On-disk files stay where they are. Destination is auto-created if missing.");
    }
  }

  return (
    <Modal opened onClose={handleClose} title="Move project" size="md">
      <div className={classes.body}>
        {error && <div className={classes.error}>{error}</div>}

        <div className={classes.fieldGroup}>
          <div className={classes.fieldLabel}>Current cwd</div>
          <div className={classes.currentCwd}>{project.cwd}</div>
        </div>

        <div className={classes.fieldGroup}>
          <label className={classes.fieldLabel} data-required>New cwd</label>
          {/* Wrapping container constrains the picker so long paths don't
           *  push the modal wider than its size="md" allowance. */}
          <div className={classes.pickerSlot}>
            <DirectoryPicker
              value={cwd}
              onChange={setCwd}
              placeholder="/home/user/projects/new-location"
              onEscape={handleClose}
              onSubmit={handleSubmit}
            />
          </div>
        </div>

        <div className={classes.toggleRow}>
          <SquareToggle
            checked={moveDirectory}
            onChange={(e) => setMoveDirectory(e.currentTarget.checked)}
            size="sm"
            disabled={loading}
            aria-label="Also move on-disk directory"
          />
          <div className={classes.toggleText}>
            <Text size="xs" fw={500}>Also move on-disk directory</Text>
            <Text size="xs" c="dimmed">
              When enabled, the backend runs <code>mv</code> from the old cwd to the new one. The destination must not exist.
            </Text>
          </div>
        </div>

        {summaryRows.length > 0 && (
          <div className={classes.summary}>
            {summaryRows.map((row, i) => (
              <div key={i} className={classes.summaryLine}>{row}</div>
            ))}
          </div>
        )}
      </div>

      <Modal.Footer>
        <Button variant="subtle" onClick={handleClose} disabled={loading}>Cancel</Button>
        <Button
          variant="filled"
          onClick={handleSubmit}
          loading={loading}
          disabled={!canSubmit}
          color={moveDirectory ? "danger" : undefined}
        >
          {moveDirectory ? "Move directory" : "Re-anchor"}
        </Button>
      </Modal.Footer>
    </Modal>
  );
}
