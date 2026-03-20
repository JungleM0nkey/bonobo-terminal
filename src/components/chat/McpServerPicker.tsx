import { useState } from "react";
import { Box, Text, Group, Badge } from "@mantine/core";
import { IconPlug, IconCheck, IconX, IconLoader2 } from "@tabler/icons-react";
import { apiFetch } from "../../services/api";
import { toMcp2cliTransport } from "../../services/slashCommands";
import type { McpServerCardData } from "../../types/chat";
import classes from "./McpServerPicker.module.css";

type CardStatus = "idle" | "registered" | "adding" | "added" | "error";

interface McpServerPickerProps {
  servers: McpServerCardData[];
}

export function McpServerPicker({ servers }: McpServerPickerProps) {
  const [statuses, setStatuses] = useState<Record<string, CardStatus>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});

  const handleAdd = async (server: McpServerCardData) => {
    const current = statuses[server.name] ?? (server.alreadyRegistered ? "registered" : "idle");
    if (current !== "idle" && current !== "error") return;

    setStatuses((s) => ({ ...s, [server.name]: "adding" }));
    setErrors((e) => ({ ...e, [server.name]: "" }));

    try {
      const res = await apiFetch("/api/system/cli-tools/sources", {
        method: "POST",
        body: JSON.stringify({
          name: server.name,
          url: server.url,
          transport: toMcp2cliTransport(server.transport),
        }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
        throw new Error(data.error ?? `HTTP ${res.status}`);
      }

      setStatuses((s) => ({ ...s, [server.name]: "added" }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Registration failed";
      setStatuses((s) => ({ ...s, [server.name]: "error" }));
      setErrors((e) => ({ ...e, [server.name]: msg }));
    }
  };

  return (
    <Box className={classes.grid}>
      {servers.map((server) => {
        const status: CardStatus = statuses[server.name]
          ?? (server.alreadyRegistered ? "registered" : "idle");

        return (
          <Box
            key={server.name}
            className={classes.card}
            data-status={status}
            onClick={() => handleAdd(server)}
          >
            <Group gap={6} mb={4} wrap="nowrap">
              <IconPlug size={14} style={{ flexShrink: 0 }} />
              <Text size="sm" fw={600} truncate>
                {server.name}
              </Text>
            </Group>

            <Group gap={6} mb={4}>
              <Badge size="xs" variant="light" color="gray">
                {server.transport}
              </Badge>
              <Badge size="xs" variant="light" color="teal">
                {server.toolCount} tool{server.toolCount !== 1 ? "s" : ""}
              </Badge>
              {server.connected && (
                <Badge size="xs" variant="dot" color="green">
                  online
                </Badge>
              )}
            </Group>

            {server.url && (
              <Text size="xs" c="dimmed" truncate mb={2}>
                {server.url}
              </Text>
            )}

            <StatusLine status={status} error={errors[server.name]} />
          </Box>
        );
      })}
    </Box>
  );
}

function StatusLine({ status, error }: { status: CardStatus; error?: string }) {
  if (status === "registered") {
    return (
      <Group gap={4}>
        <IconCheck size={12} color="var(--mantine-color-dimmed)" />
        <Text size="xs" c="dimmed">Already registered</Text>
      </Group>
    );
  }

  if (status === "adding") {
    return (
      <Group gap={4}>
        <IconLoader2 size={12} className={classes.spin} />
        <Text size="xs" c="dimmed">Registering...</Text>
      </Group>
    );
  }

  if (status === "added") {
    return (
      <Group gap={4}>
        <IconCheck size={12} color="var(--mantine-color-green-5)" />
        <Text size="xs" c="green">Registered</Text>
      </Group>
    );
  }

  if (status === "error" && error) {
    return (
      <Group gap={4}>
        <IconX size={12} color="var(--mantine-color-red-5)" />
        <Text size="xs" c="red" truncate>{error}</Text>
      </Group>
    );
  }

  return (
    <Text size="xs" c="dimmed">Click to add</Text>
  );
}
