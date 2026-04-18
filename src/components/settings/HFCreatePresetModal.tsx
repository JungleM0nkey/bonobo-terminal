import { Modal, Stack, TextInput, Textarea, Button } from "@bonobo/ui";
import { useState } from "react";

interface Props {
  opened: boolean;
  onClose: () => void;
  modelPath: string;
  filename: string;
  onSave: (preset: { id: string; label: string; description: string; modelPath: string }) => void;
}

export function HFCreatePresetModal({ opened, onClose, modelPath, filename, onSave }: Props) {
  const [label, setLabel] = useState(filename.replace(".gguf", ""));
  const [description, setDescription] = useState("");

  const handleSave = () => {
    onSave({
      id: label.toLowerCase().replace(/\s+/g, "-"),
      label,
      description,
      modelPath,
    });
    onClose();
  };

  return (
    <Modal opened={opened} onClose={onClose} title="Create Model Preset" size="md">
      <Stack>
        <TextInput
          label="Preset Name"
          value={label}
          onChange={(e) => setLabel(e.currentTarget.value)}
        />
        <Textarea
          label="Description"
          value={description}
          onChange={(e) => setDescription(e.currentTarget.value)}
        />
        <TextInput
          label="Model Path"
          value={modelPath}
          disabled
          description="Auto-detected from download location"
        />
        <Button onClick={handleSave}>Create Preset</Button>
      </Stack>
    </Modal>
  );
}
