import { Button, Modal, Text } from "@bonobo/ui";

interface DeleteAllScreenshotsModalProps {
  opened: boolean;
  onClose: () => void;
  count: number;
  onConfirm: () => void;
}

export function DeleteAllScreenshotsModal({ opened, onClose, count, onConfirm }: DeleteAllScreenshotsModalProps) {
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={<Text size="sm" fw={600}>Delete all screenshots?</Text>}
      size="sm"
      centered
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        <Text size="sm">
          This will permanently delete all {count} screenshot{count !== 1 ? "s" : ""}. This action cannot be undone.
        </Text>
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
          <Button variant="subtle" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="filled" color="red" onClick={() => { onConfirm(); onClose(); }}>
            Delete all
          </Button>
        </div>
      </div>
    </Modal>
  );
}
