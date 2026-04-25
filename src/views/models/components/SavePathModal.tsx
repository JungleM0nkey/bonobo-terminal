import { useEffect, useState } from "react";
import { Alert, Button, Modal, Stack, Text } from "@bonobo/ui";
import { DirectoryPicker } from "../../../components/shared/DirectoryPicker.js";
import { apiSetModelsDir, SetModelsDirError, type PathsStatus } from "../../../services/systemPathsApi.js";

interface SavePathModalProps {
  opened: boolean;
  initialPath: string;
  onClose: () => void;
  onSaved: (next: PathsStatus) => void;
}

/**
 * Edit the on-disk directory where downloaded GGUF models are saved.
 *
 * The server validates the path (must be absolute, not a protected system
 * location, must be writable); any validation failure is surfaced inline as
 * an <Alert> in the modal body so the user can correct it without losing
 * what they typed.
 *
 * Scope note: this changes the save location for *future* downloads only.
 * Existing installed models keep their current on-disk locations; their
 * modelPath rows in SQLite continue pointing at the old directory and
 * remain fully usable.
 */
export function SavePathModal({ opened, initialPath, onClose, onSaved }: SavePathModalProps) {
  const [path, setPath] = useState(initialPath);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (opened) {
      setPath(initialPath);
      setError(null);
    }
  }, [opened, initialPath]);

  const trimmed = path.trim();
  const isAbsolute = trimmed.startsWith("/");
  const canSave = !saving && isAbsolute && trimmed !== initialPath;

  async function handleSave() {
    setSaving(true);
    setError(null);
    try {
      const next = await apiSetModelsDir(trimmed);
      onSaved(next);
    } catch (err) {
      const msg = err instanceof SetModelsDirError ? err.message : String(err);
      setError(msg);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal opened={opened} onClose={onClose} title="Model save directory" size="md">
      <Stack gap="sm">
        <Text size="sm" c="dimmed">
          Downloaded model weights will be saved under this directory,
          namespaced by <code>&lt;owner&gt;_&lt;repo&gt;/</code> subdirs.
        </Text>
        <Stack gap={4}>
          <Text size="sm" fw={500}>Path (absolute)</Text>
          <DirectoryPicker
            value={path}
            onChange={setPath}
            onSubmit={() => { if (canSave) void handleSave(); }}
            onEscape={onClose}
            placeholder="/home/you/models"
            autoFocus
          />
          {!isAbsolute && trimmed.length > 0 && (
            <Text size="xs" c="dimmed">Path must start with <code>/</code>.</Text>
          )}
        </Stack>
        <Alert color="yellow" variant="light">
          Existing installed models are not moved. This applies to new
          downloads only — previously downloaded weights stay in their
          current location and continue to work.
        </Alert>
        {error && (
          <Alert color="red" variant="light">
            {error}
          </Alert>
        )}
      </Stack>
      <Modal.Footer>
        <Button variant="subtle" onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button onClick={() => void handleSave()} loading={saving} disabled={!canSave}>
          Save
        </Button>
      </Modal.Footer>
    </Modal>
  );
}
