import { useState, useEffect, useCallback } from "react";
import {
  Stack,
  Group,
  Text,
  Paper,
  Badge,
  ActionIcon,
  Divider,
} from "@mantine/core";
import { IconPlugOff, IconRefresh } from "@tabler/icons-react";
import { TunnelDashboard } from "./TunnelDashboard";
import { apiFetch } from "../../services/api";

interface SshConnection {
  id: string;
  host: string;
  hostname: string;
  port: number;
  username: string;
  state: string;
  connectedAt: string | null;
  hasJumpHost?: boolean;
}

export function SshSettings() {
  const [connections, setConnections] = useState<SshConnection[]>([]);
  const [hosts, setHosts] = useState<string[]>([]);

  const fetchData = useCallback(async () => {
    try {
      const [connRes, hostsRes] = await Promise.all([
        apiFetch("/api/ssh/connections"),
        apiFetch("/api/ssh/hosts"),
      ]);
      if (connRes.ok) setConnections(await connRes.json());
      if (hostsRes.ok) setHosts(await hostsRes.json());
    } catch {
      // server might not be running
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const disconnectSsh = async (id: string) => {
    await apiFetch(`/api/ssh/connections/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    await fetchData();
  };

  const stateColor = (state: string) => {
    switch (state) {
      case "connected":
        return "green";
      case "connecting":
        return "yellow";
      case "error":
        return "red";
      default:
        return "gray";
    }
  };

  return (
    <Stack gap="md">
      <Group justify="space-between">
        <Text fw={600} size="sm">
          SSH Connections
        </Text>
        <ActionIcon size="sm" variant="subtle" onClick={fetchData} title="Refresh">
          <IconRefresh size={14} />
        </ActionIcon>
      </Group>

      {connections.length === 0 ? (
        <Text size="xs" c="dimmed" ta="center">
          No active SSH connections. Use the chat to connect via ssh_connect tool.
        </Text>
      ) : (
        connections.map((conn) => (
          <Paper key={conn.id} withBorder p="sm" radius="sm">
            <Group justify="space-between" wrap="nowrap">
              <Stack gap={2}>
                <Group gap="xs">
                  <Text size="sm" fw={500}>
                    {conn.username}@{conn.host}
                  </Text>
                  <Badge size="xs" color={stateColor(conn.state)} variant="dot">
                    {conn.state}
                  </Badge>
                </Group>
                <Text size="xs" c="dimmed">
                  {conn.hostname}:{conn.port}
                  {conn.hasJumpHost && " (via jump host)"}
                </Text>
              </Stack>
              <ActionIcon
                size="sm"
                variant="subtle"
                color="red"
                onClick={() => disconnectSsh(conn.id)}
                title="Disconnect"
              >
                <IconPlugOff size={14} />
              </ActionIcon>
            </Group>
          </Paper>
        ))
      )}

      <TunnelDashboard />

      {hosts.length > 0 && (
        <>
          <Divider label="SSH Config Hosts" labelPosition="left" />
          <Text size="xs" c="dimmed">
            Available hosts from ~/.ssh/config:
          </Text>
          <Group gap={4}>
            {hosts.map((host) => (
              <Badge key={host} size="sm" variant="light" color="gray">
                {host}
              </Badge>
            ))}
          </Group>
        </>
      )}
    </Stack>
  );
}
