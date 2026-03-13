import { useState, useEffect, useRef } from "react";
import { Box } from "@mantine/core";
import { IconBrain } from "@tabler/icons-react";
import { CollapsibleSection } from "./shared/CollapsibleSection";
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
    <Box mb="xs">
      <CollapsibleSection
        opened={opened}
        onToggle={() => setOpened((o) => !o)}
        icon={<IconBrain size={14} />}
        label={isStreaming ? "Thinking..." : "Thinking"}
        className={classes.root}
        contentClassName={classes.content}
      >
        <StreamingMarkdown content={content} isStreaming={isStreaming} />
      </CollapsibleSection>
    </Box>
  );
}
