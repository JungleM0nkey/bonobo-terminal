import { Modal, Text } from "@bonobo/ui";
import { UpdatePanel } from "../../../settings/update/UpdatePanel";

interface UpdateModalProps {
  opened: boolean;
  onClose: () => void;
}

export function UpdateModal({ opened, onClose }: UpdateModalProps) {
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={<Text size="sm" fw={600}>ik_llama.cpp Updates</Text>}
      size="md"
      centered
    >
      <UpdatePanel />
    </Modal>
  );
}
