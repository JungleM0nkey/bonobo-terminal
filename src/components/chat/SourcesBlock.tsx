import { useState } from "react";
import { UnstyledButton, Collapse, Text, Group, Box, Anchor } from "@mantine/core";
import { IconChevronRight, IconWorldWww } from "@tabler/icons-react";
import type { SourceCitation } from "../../types/chat";
import classes from "./SourcesBlock.module.css";

interface SourcesBlockProps {
  sources: SourceCitation[];
}

export function SourcesBlock({ sources }: SourcesBlockProps) {
  const [opened, setOpened] = useState(false);

  if (sources.length === 0) return null;

  return (
    <Box className={classes.root} my="xs">
      <UnstyledButton
        onClick={() => setOpened((o) => !o)}
        className={classes.toggle}
      >
        <Group gap={6}>
          <IconWorldWww size={14} />
          <Text size="xs" fw={500}>
            Sources ({sources.length})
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
          {sources.map((src) => (
            <Box key={src.url} className={classes.source}>
              <Anchor
                href={src.url}
                target="_blank"
                rel="noopener noreferrer"
                size="xs"
                fw={500}
                className={classes.title}
              >
                {src.title}
              </Anchor>
              <Text size="xs" c="dimmed" truncate className={classes.url}>
                {src.url}
              </Text>
            </Box>
          ))}
        </Box>
      </Collapse>
    </Box>
  );
}
