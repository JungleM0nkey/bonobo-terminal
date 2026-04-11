import { Group, Text } from "@mantine/core";
import { CopyIconButton } from "./CopyIconButton";

export const Default = () => (
  <Group gap="xs">
    <Text size="sm">Click to copy:</Text>
    <CopyIconButton value="Hello, World!" />
  </Group>
);

export const CustomLabel = () => (
  <Group gap="xs">
    <Text size="sm" ff="monospace">npm install @bonobo/ui</Text>
    <CopyIconButton value="npm install @bonobo/ui" label="Copy command" />
  </Group>
);
