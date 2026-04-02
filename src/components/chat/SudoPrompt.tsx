import { useState, useCallback } from "react";
import { Group, Text, TextInput, Button, Paper } from "@mantine/core";
import { IconLock, IconTerminal2 } from "@tabler/icons-react";
import { useToolStore } from "../../stores/toolStore.js";
import classes from "./SudoPrompt.module.css";

export function SudoPrompt() {
  const sudoPrompt = useToolStore((s) => s.sudoPrompt);
  const [password, setPassword] = useState("");

  const handleSubmit = useCallback(() => {
    if (!sudoPrompt || !password) return;
    sudoPrompt.resolve(password);
    setPassword("");
  }, [sudoPrompt, password]);

  const handleCancel = useCallback(() => {
    if (!sudoPrompt) return;
    sudoPrompt.resolve(null);
    setPassword("");
  }, [sudoPrompt]);

  if (!sudoPrompt) return null;

  return (
    <Paper className={classes.root} shadow="md" radius="md" p="sm">
      <Group gap={8} mb={8}>
        <IconLock size={16} color="var(--mantine-color-yellow-5)" />
        <Text size="sm" fw={600}>
          Sudo password required
        </Text>
      </Group>
      <Group gap={6} mb={10}>
        <IconTerminal2 size={12} color="var(--mantine-color-dimmed)" />
        <Text size="xs" c="dimmed" truncate style={{ maxWidth: 400 }}>
          {sudoPrompt.command}
        </Text>
      </Group>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleSubmit();
        }}
      >
        <Group gap="xs">
          <TextInput
            type="password"
            placeholder="Enter password..."
            size="sm"
            value={password}
            onChange={(e) => setPassword(e.currentTarget.value)}
            autoFocus
            style={{ flex: 1 }}
          />
          <Button size="sm" color="yellow" variant="light" type="submit" disabled={!password}>
            Submit
          </Button>
          <Button size="sm" variant="subtle" color="gray" onClick={handleCancel}>
            Cancel
          </Button>
        </Group>
      </form>
    </Paper>
  );
}
