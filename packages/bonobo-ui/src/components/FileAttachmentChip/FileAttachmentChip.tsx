import { ActionIcon, Box, Image, Text } from "@mantine/core";
import { IconFile, IconX } from "@tabler/icons-react";
import classes from "./FileAttachmentChip.module.css";

export interface FileAttachmentChipProps {
  file: File;
  previewUrl: string | null;
  onRemove: () => void;
  isTextFile?: boolean;
  knowledgeMode?: boolean;
  onToggleKnowledgeMode?: () => void;
}

export function FileAttachmentChip({ file, previewUrl, onRemove, isTextFile, knowledgeMode, onToggleKnowledgeMode }: FileAttachmentChipProps) {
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
        {isTextFile && (
          <button
            className={classes.kbToggle}
            onClick={(e) => { e.stopPropagation(); onToggleKnowledgeMode?.(); }}
            title={knowledgeMode ? "Will save to Knowledge Base" : "Will send to LLM"}
            data-active={knowledgeMode || undefined}
            aria-label={knowledgeMode ? "Mode: save to Knowledge Base" : "Mode: send to LLM"}
          >
            {knowledgeMode ? "KB" : "LLM"}
          </button>
        )}
        <ActionIcon size="xs" variant="subtle" onClick={onRemove} aria-label="Remove attachment">
          <IconX size={12} />
        </ActionIcon>
      </Box>
    </Box>
  );
}
