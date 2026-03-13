import { useState } from "react";
import {
  Badge,
  Collapse,
  Group,
  Text,
  UnstyledButton,
  type MantineColor,
} from "@mantine/core";
import { IconChevronDown, IconChevronRight } from "@tabler/icons-react";

/* ── StatusDot ─────────────────────────────────────────────────── */

interface StatusDotProps {
  label: string;
  color: MantineColor;
}

export function StatusDot({ label, color }: StatusDotProps) {
  return (
    <Badge size="sm" color={color} variant="dot" py={4}>
      {label}
    </Badge>
  );
}

/* ── SectionHeader ─────────────────────────────────────────────── */

interface SectionHeaderProps {
  title: string;
  icon?: React.ReactNode;
  right?: React.ReactNode;
}

export function SectionHeader({ title, icon, right }: SectionHeaderProps) {
  return (
    <Group justify="space-between" wrap="nowrap">
      <Group gap="xs" wrap="nowrap">
        {icon}
        <Text fw={600} size="sm">
          {title}
        </Text>
      </Group>
      {right}
    </Group>
  );
}

/* ── CollapsibleSection ────────────────────────────────────────── */

interface CollapsibleSectionProps {
  title: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}

export function CollapsibleSection({
  title,
  defaultOpen = false,
  children,
}: CollapsibleSectionProps) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <>
      <UnstyledButton onClick={() => setOpen((o) => !o)}>
        <Group gap={4}>
          {open ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}
          <Text size="xs" c="dimmed">
            {title}
          </Text>
        </Group>
      </UnstyledButton>
      <Collapse in={open}>{children}</Collapse>
    </>
  );
}
