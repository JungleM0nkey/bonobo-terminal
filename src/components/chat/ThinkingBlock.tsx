import { useState, useEffect, useRef } from "react";
import { UnstyledButton, Collapse, Text, Group, Box } from "@mantine/core";
import { IconChevronRight, IconBrain } from "@tabler/icons-react";
import { StreamingMarkdown } from "./StreamingMarkdown";
import classes from "./ThinkingBlock.module.css";

interface ThinkingBlockProps {
  content: string;
  isStreaming?: boolean;
}

export function ThinkingBlock({ content, isStreaming = false }: ThinkingBlockProps) {
  const [opened, setOpened] = useState(isStreaming);
  const wasStreaming = useRef(isStreaming);

  // Auto-open when streaming starts, auto-collapse when streaming ends
  useEffect(() => {
    if (isStreaming) {
      setOpened(true);
    } else if (wasStreaming.current) {
      setOpened(false);
    }
    wasStreaming.current = isStreaming;
  }, [isStreaming]);

  return (
    <Box className={classes.root} mb="xs">
      <UnstyledButton
        onClick={() => setOpened((o) => !o)}
        className={classes.toggle}
      >
        <Group gap={6}>
          <IconBrain size={14} />
          <Text size="xs" fw={500}>
            {isStreaming ? "Thinking..." : "Thinking"}
          </Text>
          <IconChevronRight
            size={12}
            className={classes.chevron}
            data-opened={opened || undefined}
          />
        </Group>
      </UnstyledButton>
      <Collapse in={opened}>
        <Box className={classes.content}>
          <StreamingMarkdown content={content} isStreaming={isStreaming} />
        </Box>
      </Collapse>
    </Box>
  );
}
