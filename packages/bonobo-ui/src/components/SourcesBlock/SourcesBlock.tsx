import { useState } from "react";
import { Box, Anchor, Text } from "@mantine/core";
import { IconWorldWww } from "@tabler/icons-react";
import { CollapsibleSection } from "../CollapsibleSection";
import type { SourceCitation } from "../../types/tools";
import classes from "./SourcesBlock.module.css";

export interface SourcesBlockProps {
  sources: SourceCitation[];
}

export function SourcesBlock({ sources }: SourcesBlockProps) {
  const [opened, setOpened] = useState(false);

  if (sources.length === 0) return null;

  return (
    <Box my="xs">
      <CollapsibleSection
        opened={opened}
        onToggle={() => setOpened((o) => !o)}
        icon={<IconWorldWww size={14} />}
        label={`Sources (${sources.length})`}
        className={classes.root}
        contentClassName={classes.content}
      >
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
      </CollapsibleSection>
    </Box>
  );
}
