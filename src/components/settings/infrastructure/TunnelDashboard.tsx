import { useState, useEffect, useCallback } from "react";
import {
  Stack,
  Group,
  Text,
  Paper,
  Badge,
  ActionIcon,
  Divider,
} from "@bonobo/ui";
import { IconX, IconRefresh, IconArrowRight } from "@tabler/icons-react";
import { apiFetch } from "../../../services/api";

interface TunnelInfo {
  id: string;
  connectionId: string;
  localPort: number;
  remoteHost: string;
  remotePort: number;
  activeStreams: number;
}

export function TunnelDashboard() {
  const [tunnels, setTunnels] = useState<TunnelInfo[]>([]);

  const fetchTunnels = useCallback(async () => {
    try {
      const res = await apiFetch("/api/ssh/tunnels");
      if (res.ok) setTunnels(await res.json());
    } catch (e) {
      console.debug("[TunnelDashboard] failed to fetch tunnels:", e);
    }
  }, []);

  useEffect(() => {
    fetchTunnels();
  }, [fetchTunnels]);

  const closeTunnel = async (id: string) => {
    await apiFetch(`/api/ssh/tunnels/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    await fetchTunnels();
  };

  if (tunnels.length === 0) return null;

  return (
    <>
      <Divider label="SSH Tunnels" labelPosition="left" />
      <Stack gap="xs">
        <Group justify="space-between">
          <Text fw={600} size="sm">
            Active Tunnels
          </Text>
          <ActionIcon size="sm" variant="subtle" onClick={fetchTunnels} title="Refresh">
            <IconRefresh size={14} />
          </ActionIcon>
        </Group>
        {tunnels.map((tunnel) => (
          <Paper key={tunnel.id} withBorder p="sm" radius="sm">
            <Group justify="space-between" wrap="nowrap">
              <Stack gap={2}>
                <Group gap={6}>
                  <Text size="sm" fw={500} ff="monospace">
                    :{tunnel.localPort}
                  </Text>
                  <IconArrowRight size={12} />
                  <Text size="sm" fw={500} ff="monospace">
                    {tunnel.remoteHost}:{tunnel.remotePort}
                  </Text>
                </Group>
                <Group gap="xs">
                  <Badge size="xs" variant="light" color="teal">
                    {tunnel.activeStreams} stream{tunnel.activeStreams !== 1 ? "s" : ""}
                  </Badge>
                  <Text size="xs" c="dimmed">
                    conn: {tunnel.connectionId.slice(0, 8)}...
                  </Text>
                </Group>
              </Stack>
              <ActionIcon
                size="sm"
                variant="subtle"
                color="red"
                onClick={() => closeTunnel(tunnel.id)}
                title="Close tunnel"
              >
                <IconX size={14} />
              </ActionIcon>
            </Group>
          </Paper>
        ))}
      </Stack>
    </>
  );
}
