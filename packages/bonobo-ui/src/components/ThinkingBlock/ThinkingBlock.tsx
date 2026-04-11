import { useState, useEffect, useRef, type ReactNode } from "react";
import { Box } from "@mantine/core";
import { IconBrain } from "@tabler/icons-react";
import { CollapsibleSection } from "../CollapsibleSection";
import classes from "./ThinkingBlock.module.css";

export interface ThinkingBlockProps {
  /** Content to render inside the collapsible section. */
  children: ReactNode;
  isStreaming?: boolean;
}

export function ThinkingBlock({ children, isStreaming = false }: ThinkingBlockProps) {
  const [opened, setOpened] = useState(isStreaming);
  const wasStreaming = useRef(isStreaming);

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
        {children}
      </CollapsibleSection>
    </Box>
  );
}
