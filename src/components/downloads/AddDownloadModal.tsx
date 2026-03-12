import { useState } from "react";
import { Button, Group, Modal, TextInput } from "@mantine/core";

interface Props {
  opened: boolean;
  onClose: () => void;
  onSubmit: (url: string, filename?: string) => void;
}

export function AddDownloadModal({ opened, onClose, onSubmit }: Props) {
  const [url, setUrl] = useState("");
  const [filename, setFilename] = useState("");

  const handleSubmit = () => {
    const trimmedUrl = url.trim();
    if (!trimmedUrl) return;
    onSubmit(trimmedUrl, filename.trim() || undefined);
    setUrl("");
    setFilename("");
    onClose();
  };

  return (
    <Modal opened={opened} onClose={onClose} title="Add Download" size="md">
      <TextInput
        label="URL"
        placeholder="https://example.com/file.gguf"
        value={url}
        onChange={(e) => setUrl(e.currentTarget.value)}
        autoFocus
        onKeyDown={(e) => e.key === "Enter" && handleSubmit()}
      />
      <TextInput
        label="Filename (optional)"
        placeholder="Auto-detected from URL"
        value={filename}
        onChange={(e) => setFilename(e.currentTarget.value)}
        mt="sm"
        onKeyDown={(e) => e.key === "Enter" && handleSubmit()}
      />
      <Group justify="flex-end" mt="md">
        <Button variant="subtle" onClick={onClose}>Cancel</Button>
        <Button onClick={handleSubmit} disabled={!url.trim()}>Download</Button>
      </Group>
    </Modal>
  );
}
