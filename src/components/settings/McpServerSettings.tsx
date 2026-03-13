import { useState, useEffect, useCallback } from "react";
import {
  Stack,
  Group,
  TextInput,
  Select,
  Button,
  Paper,
  Text,
  Badge,
  ActionIcon,
  Collapse,
  Divider,
  Alert,
} from "@mantine/core";
import {
  IconPlug,
  IconPlugOff,
  IconRefresh,
  IconChevronDown,
  IconChevronRight,
  IconInfoCircle,
} from "@tabler/icons-react";
import { apiFetch } from "../../services/api";

interface McpServerInfo {
  name: string;
  connected: boolean;
  tools: Array<{ name: string; description?: string }>;
}

export function McpServerSettings() {
  const [servers, setServers] = useState<McpServerInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // New server form
  const [name, setName] = useState("");
  const [transport, setTransport] = useState<string | null>("sse");
  const [url, setUrl] = useState("");
  const [command, setCommand] = useState("");
  const [args, setArgs] = useState("");
  const [adding, setAdding] = useState(false);

  // Expanded server details
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const fetchServers = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch("/api/mcp/servers");
      if (res.ok) {
        setServers(await res.json());
      }
    } catch (e) {
      console.debug("[McpServerSettings] failed to fetch servers:", e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchServers();
  }, [fetchServers]);

  const addServer = async () => {
    setAdding(true);
    setError(null);
    try {
      const body: Record<string, unknown> = {
        name,
        transport,
      };
      if (transport === "sse") {
        body.url = url;
      } else {
        body.command = command;
        if (args.trim()) {
          body.args = args.split(/\s+/).filter(Boolean);
        }
      }

      const res = await apiFetch("/api/mcp/servers", {
        method: "POST",
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        const data = await res.json();
        setError(data.error || `Failed (${res.status})`);
        return;
      }

      // Reset form
      setName("");
      setUrl("");
      setCommand("");
      setArgs("");
      await fetchServers();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Connection failed");
    } finally {
      setAdding(false);
    }
  };

  const disconnectServer = async (serverName: string) => {
    await apiFetch(`/api/mcp/servers/${encodeURIComponent(serverName)}`, {
      method: "DELETE",
    });
    await fetchServers();
  };

  const testServer = async (serverName: string) => {
    try {
      const res = await apiFetch(
        `/api/mcp/servers/${encodeURIComponent(serverName)}/test`,
        { method: "POST" }
      );
      if (res.ok) {
        await fetchServers();
      }
    } catch (e) {
      console.debug("[McpServerSettings] test failed:", e);
    }
  };

  const toggleExpanded = (serverName: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(serverName)) {
        next.delete(serverName);
      } else {
        next.add(serverName);
      }
      return next;
    });
  };

  return (
    <Stack gap="md">
      {/* Connected servers */}
      {servers.map((server) => (
        <Paper key={server.name} withBorder p="sm" radius="sm">
          <Group justify="space-between" wrap="nowrap">
            <Group gap="xs" wrap="nowrap">
              <ActionIcon
                size="xs"
                variant="subtle"
                onClick={() => toggleExpanded(server.name)}
              >
                {expanded.has(server.name) ? (
                  <IconChevronDown size={12} />
                ) : (
                  <IconChevronRight size={12} />
                )}
              </ActionIcon>
              <Text size="sm" fw={500}>
                {server.name}
              </Text>
              <Badge size="xs" color="green" variant="dot">
                {server.tools.length} tools
              </Badge>
            </Group>
            <Group gap={4}>
              <ActionIcon
                size="sm"
                variant="subtle"
                onClick={() => testServer(server.name)}
                title="Refresh tools"
              >
                <IconRefresh size={14} />
              </ActionIcon>
              <ActionIcon
                size="sm"
                variant="subtle"
                color="red"
                onClick={() => disconnectServer(server.name)}
                title="Disconnect"
              >
                <IconPlugOff size={14} />
              </ActionIcon>
            </Group>
          </Group>
          <Collapse in={expanded.has(server.name)}>
            <Stack gap={2} mt="xs">
              {server.tools.map((tool) => (
                <Text key={tool.name} size="xs" c="dimmed">
                  {tool.name}
                  {tool.description && ` — ${tool.description}`}
                </Text>
              ))}
              {server.tools.length === 0 && (
                <Text size="xs" c="dimmed" fs="italic">
                  No tools discovered
                </Text>
              )}
            </Stack>
          </Collapse>
        </Paper>
      ))}

      {servers.length === 0 && !loading && (
        <Text size="xs" c="dimmed" ta="center">
          No MCP servers connected.
        </Text>
      )}

      <Divider label="Add server" labelPosition="left" />

      {error && (
        <Alert
          color="red"
          variant="light"
          icon={<IconInfoCircle size={16} />}
          withCloseButton
          onClose={() => setError(null)}
        >
          {error}
        </Alert>
      )}

      <TextInput
        label="Name"
        placeholder="my-server"
        size="xs"
        value={name}
        onChange={(e) => setName(e.currentTarget.value)}
      />
      <Select
        label="Transport"
        size="xs"
        data={[
          { value: "sse", label: "SSE (HTTP)" },
          { value: "stdio", label: "Stdio (subprocess)" },
        ]}
        value={transport}
        onChange={setTransport}
      />
      {transport === "sse" ? (
        <TextInput
          label="URL"
          placeholder="http://localhost:11235/mcp/sse"
          size="xs"
          value={url}
          onChange={(e) => setUrl(e.currentTarget.value)}
        />
      ) : (
        <>
          <TextInput
            label="Command"
            placeholder="/usr/bin/my-mcp-server"
            size="xs"
            value={command}
            onChange={(e) => setCommand(e.currentTarget.value)}
          />
          <TextInput
            label="Arguments"
            placeholder="--flag value (space-separated)"
            size="xs"
            value={args}
            onChange={(e) => setArgs(e.currentTarget.value)}
          />
        </>
      )}
      <Button
        leftSection={<IconPlug size={14} />}
        size="xs"
        onClick={addServer}
        loading={adding}
        disabled={!name || (transport === "sse" ? !url : !command)}
      >
        Connect
      </Button>
    </Stack>
  );
}
