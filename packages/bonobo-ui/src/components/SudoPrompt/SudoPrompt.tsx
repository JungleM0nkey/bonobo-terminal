import { useState, useCallback } from "react";
import { Group, Text, TextInput, Button, Paper } from "@mantine/core";
import { IconLock, IconTerminal2 } from "@tabler/icons-react";
import classes from "./SudoPrompt.module.css";

export interface SudoPromptProps {
  /** The command requesting sudo access. Null hides the prompt. */
  prompt: { command: string } | null;
  onSubmit: (password: string) => void;
  onCancel: () => void;
}

export function SudoPrompt({ prompt, onSubmit, onCancel }: SudoPromptProps) {
  const [password, setPassword] = useState("");

  const handleSubmit = useCallback(() => {
    if (!prompt || !password) return;
    onSubmit(password);
    setPassword("");
  }, [prompt, password, onSubmit]);

  const handleCancel = useCallback(() => {
    if (!prompt) return;
    onCancel();
    setPassword("");
  }, [prompt, onCancel]);

  if (!prompt) return null;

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
          {prompt.command}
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
