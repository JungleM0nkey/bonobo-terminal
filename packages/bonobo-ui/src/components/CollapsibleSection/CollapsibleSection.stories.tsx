import { useState } from "react";
import { IconBrain, IconCode, IconSettings } from "@tabler/icons-react";
import { Badge, Text } from "@mantine/core";
import { CollapsibleSection } from "./CollapsibleSection";

export const Default = () => {
  const [open, setOpen] = useState(true);
  return (
    <CollapsibleSection
      opened={open}
      onToggle={() => setOpen((o) => !o)}
      icon={<IconBrain size={14} />}
      label="Thinking"
    >
      <Text size="sm">This content is collapsible. Click the header to toggle.</Text>
    </CollapsibleSection>
  );
};

export const WithExtra = () => {
  const [open, setOpen] = useState(false);
  return (
    <CollapsibleSection
      opened={open}
      onToggle={() => setOpen((o) => !o)}
      icon={<IconCode size={14} />}
      label="Code Analysis"
      extra={<Badge size="xs" color="blue">3 files</Badge>}
    >
      <Text size="sm">Content with an extra badge in the header.</Text>
    </CollapsibleSection>
  );
};

export const CustomColors = () => {
  const [open, setOpen] = useState(true);
  return (
    <CollapsibleSection
      opened={open}
      onToggle={() => setOpen((o) => !o)}
      icon={<IconSettings size={14} />}
      label="Configuration"
      className="custom-section"
    >
      <Text size="sm">
        Use CSS variables --cs-accent, --cs-bg, --cs-color, --cs-hover to customize colors.
      </Text>
    </CollapsibleSection>
  );
};
