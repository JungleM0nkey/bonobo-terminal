import { Button, Modal, Text } from "@bonobo/ui";

interface ClearAllDownloadsModalProps {
  opened: boolean;
  onClose: () => void;
  count: number;
  onConfirm: () => void;
}

export function ClearAllDownloadsModal({ opened, onClose, count, onConfirm }: ClearAllDownloadsModalProps) {
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={<Text size="sm" fw={600}>Clear all downloads?</Text>}
      size="sm"
      centered
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        <Text size="sm">
          This will cancel and remove all {count} download{count !== 1 ? "s" : ""} from the list. This action cannot be undone.
        </Text>
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
          <Button variant="subtle" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="filled" color="red" onClick={() => { onConfirm(); onClose(); }}>
            Clear all
          </Button>
        </div>
      </div>
    </Modal>
  );
}
