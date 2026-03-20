import { ActionIcon, Box, Image, Text } from "@mantine/core";
import { IconFile, IconX } from "@tabler/icons-react";
import classes from "./ChatInput.module.css";

interface FileAttachmentChipProps {
  file: File;
  previewUrl: string | null;
  onRemove: () => void;
}

export function FileAttachmentChip({ file, previewUrl, onRemove }: FileAttachmentChipProps) {
  return (
    <Box className={classes.attachmentRow}>
      <Box className={classes.attachmentChip}>
        {previewUrl ? (
          <Image
            src={previewUrl}
            alt="Attachment"
            h={40}
            w={40}
            radius={2}
            fit="cover"
          />
        ) : (
          <Box className={classes.fileIcon}>
            <IconFile size={20} stroke={1.5} />
          </Box>
        )}
        <Text size="xs" c="dimmed" truncate style={{ maxWidth: 160 }}>
          {file.name}
        </Text>
        <ActionIcon size="xs" variant="subtle" onClick={onRemove} aria-label="Remove attachment">
          <IconX size={12} />
        </ActionIcon>
      </Box>
    </Box>
  );
}
