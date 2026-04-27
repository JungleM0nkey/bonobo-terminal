import { useCallback, useState } from "react";
import { Alert, Button, Modal, Text, notify } from "@bonobo/ui";
import type { InstalledModel } from "@bonobo/shared-schemas";
import type { ModelPreset } from "../settings/models/modelPanelTypes.js";
import { useModelsStore } from "../../stores/modelsStore.js";

export interface PendingDelete {
  preset: ModelPreset;
  files: InstalledModel[];
}

/**
 * Shared destructive-confirm modal for deleting a local model.
 *
 * Both Settings > Providers > Local and Models > Installed surfaces invoke
 * the same flow: confirm → loop `removeInstalled` over every file backing
 * the preset (covers split-GGUF bundles) → toast result. Centralizing the
 * state + JSX here keeps the message and behavior identical across surfaces
 * — they had already drifted (settings dropped the filename hint) before
 * this extraction.
 */
export function useDeleteModel(): {
  pending: PendingDelete | null;
  request: (pending: PendingDelete) => void;
  modal: React.ReactElement;
} {
  const removeInstalled = useModelsStore((s) => s.removeInstalled);
  const [pending, setPending] = useState<PendingDelete | null>(null);

  const request = useCallback((next: PendingDelete) => setPending(next), []);
  const dismiss = useCallback(() => setPending(null), []);

  const confirm = useCallback(async () => {
    if (!pending) return;
    const { preset, files } = pending;
    try {
      // Iterate sequentially so a mid-bundle failure stops further damage.
      // The store action's optimistic prune means surviving files vanish from
      // local state even if the chain breaks; the next loadInstalled reconciles.
      for (const f of files) {
        await removeInstalled(f.repoId, f.filename);
      }
      notify({
        title: "Model deleted",
        message:
          files.length === 1
            ? files[0].filename
            : `${preset.label} (${files.length} files)`,
        color: "green",
      });
    } catch (err) {
      notify({ title: "Delete failed", message: String(err), color: "red" });
    } finally {
      setPending(null);
    }
  }, [pending, removeInstalled]);

  const modal = (
    <Modal
      opened={!!pending}
      onClose={dismiss}
      title="Delete model?"
      size="sm"
    >
      <Alert color="yellow" variant="light">
        This will delete{" "}
        {pending && pending.files.length > 1
          ? `all ${pending.files.length} GGUF files for this preset`
          : "the GGUF file from disk"}{" "}
        and remove the preset. The download is not recoverable.
      </Alert>
      {pending && (
        <Text size="sm" style={{ marginTop: 8 }}>
          {pending.preset.label}
          {pending.files.length === 1 ? ` · ${pending.files[0].filename}` : ""}
        </Text>
      )}
      <Modal.Footer>
        <Button variant="subtle" onClick={dismiss}>
          Cancel
        </Button>
        <Button color="danger" onClick={() => void confirm()}>
          Delete
        </Button>
      </Modal.Footer>
    </Modal>
  );

  return { pending, request, modal };
}
