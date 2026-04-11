import type { ReactNode } from "react";
import { UnstyledButton, Collapse, Group, Text, Box } from "@mantine/core";
import { IconChevronRight } from "@tabler/icons-react";
import classes from "./CollapsibleSection.module.css";

export interface CollapsibleSectionProps {
  opened: boolean;
  onToggle: () => void;
  icon: ReactNode;
  label: ReactNode;
  children: ReactNode;
  className?: string;
  contentClassName?: string;
  /** Extra content placed before the chevron (badges, etc.) */
  extra?: ReactNode;
}

export function CollapsibleSection({
  opened,
  onToggle,
  icon,
  label,
  children,
  className,
  contentClassName,
  extra,
}: CollapsibleSectionProps) {
  return (
    <Box className={`${classes.root}${className ? ` ${className}` : ""}`}>
      <UnstyledButton onClick={onToggle} className={classes.toggle}>
        <Group gap={6}>
          {icon}
          <Text size="xs" fw={500} style={{ flex: 1 }} truncate component="div">
            {label}
          </Text>
          {extra}
          <IconChevronRight
            size={12}
            className={classes.chevron}
            data-opened={opened || undefined}
          />
        </Group>
      </UnstyledButton>
      <Collapse in={opened}>
        <Box className={contentClassName ?? classes.content}>
          {children}
        </Box>
      </Collapse>
    </Box>
  );
}
