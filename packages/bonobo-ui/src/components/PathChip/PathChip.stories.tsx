import { Stack } from "@mantine/core";
import { PathChip } from "./PathChip";

export const Default = () => (
  <PathChip path="src/components/chat/StreamingMarkdown.tsx" />
);

export const FullPath = () => (
  <PathChip path="src/components/chat/StreamingMarkdown.tsx" full />
);

export const Copyable = () => (
  <PathChip path="server/src/index.ts" copyable />
);

export const Directory = () => (
  <PathChip path="src/components/chat" isDirectory />
);

export const VariousTypes = () => (
  <Stack gap="xs">
    <PathChip path="src/index.ts" />
    <PathChip path="server/main.py" />
    <PathChip path="Dockerfile" />
    <PathChip path="styles.css" />
    <PathChip path="README.md" />
    <PathChip path="data.json" />
    <PathChip path="photo.png" />
    <PathChip path="src/lib" isDirectory />
  </Stack>
);
