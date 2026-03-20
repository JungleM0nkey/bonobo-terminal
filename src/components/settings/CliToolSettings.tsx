import { useState, useEffect, useCallback } from "react";
import {
  Stack,
  Group,
  Paper,
  Text,
  Badge,
  ActionIcon,
  Collapse,
} from "@mantine/core";
import {
  IconRefresh,
  IconChevronDown,
  IconChevronRight,
} from "@tabler/icons-react";
import { apiFetch } from "../../services/api";

/* ── Types ────────────────────────────────────────────────────── */

interface OcliProfile {
  name: string;
  apiBaseUrl: string;
  specUrl?: string;
  authType?: "bearer" | "basic";
}

interface Mcp2cliSource {
  name: string;
  type: "mcp";
  url: string;
  transport: "auto" | "sse" | "streamable";
  authHeader?: string;
}

interface CliToolLayerStatus {
  ocli: { installed: boolean; profiles: OcliProfile[] };
  mcp2cli: { installed: boolean; sources: Mcp2cliSource[] };
}

type AccessLevels = Record<string, "read-only" | "read-write">;

/* ── Component ────────────────────────────────────────────────── */

export function CliToolSettings() {
  const [status, setStatus] = useState<CliToolLayerStatus | null>(null);
  const [accessLevels, setAccessLevels] = useState<AccessLevels>({});
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const [statusRes, accessRes] = await Promise.all([
        apiFetch("/api/system/cli-tools"),
        apiFetch("/api/system/cli-tools/access-levels"),
      ]);
      if (statusRes.ok) {
        setStatus(await statusRes.json());
      }
      if (accessRes.ok) {
        setAccessLevels(await accessRes.json());
      }
    } catch (e) {
      console.debug("[CliToolSettings] failed to fetch:", e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await apiFetch("/api/system/cli-tools/refresh", { method: "POST" });
      await fetchData();
    } catch (e) {
      console.debug("[CliToolSettings] refresh failed:", e);
    } finally {
      setRefreshing(false);
    }
  };

  const toggleExpanded = (name: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(name)) {
        next.delete(name);
      } else {
        next.add(name);
      }
      return next;
    });
  };

  const profiles = status?.ocli.profiles ?? [];
  const sources = status?.mcp2cli.sources ?? [];
  const hasItems = profiles.length > 0 || sources.length > 0;

  return (
    <Stack gap="sm">
      <Group justify="flex-end">
        <ActionIcon
          size="sm"
          variant="subtle"
          onClick={handleRefresh}
          loading={refreshing}
          disabled={refreshing || loading}
          title="Refresh profiles"
        >
          <IconRefresh size={14} />
        </ActionIcon>
      </Group>

      {/* Ocli profiles */}
      {profiles.map((profile) => (
        <Paper key={`ocli-${profile.name}`} withBorder p="sm" radius="sm">
          <Group justify="space-between" wrap="nowrap">
            <Group gap="xs" wrap="nowrap">
              <ActionIcon
                size="xs"
                variant="subtle"
                onClick={() => toggleExpanded(`ocli-${profile.name}`)}
              >
                {expanded.has(`ocli-${profile.name}`) ? (
                  <IconChevronDown size={12} />
                ) : (
                  <IconChevronRight size={12} />
                )}
              </ActionIcon>
              <Text size="sm" fw={500}>
                {profile.name}
              </Text>
            </Group>
            <Group gap={4} wrap="nowrap">
              {accessLevels[profile.name] && (
                <Badge
                  size="xs"
                  color={accessLevels[profile.name] === "read-only" ? "green" : "blue"}
                  variant="light"
                >
                  {accessLevels[profile.name]}
                </Badge>
              )}
              <Badge size="xs" color="blue" variant="light">
                api
              </Badge>
            </Group>
          </Group>
          <Collapse in={expanded.has(`ocli-${profile.name}`)}>
            <Stack gap={2} mt="xs">
              <Text size="xs" c="dimmed">
                URL: {profile.apiBaseUrl}
              </Text>
              {profile.authType && (
                <Text size="xs" c="dimmed">
                  Auth: {profile.authType}
                </Text>
              )}
            </Stack>
          </Collapse>
        </Paper>
      ))}

      {/* Mcp2cli sources */}
      {sources.map((source) => (
        <Paper key={`mcp-${source.name}`} withBorder p="sm" radius="sm">
          <Group justify="space-between" wrap="nowrap">
            <Group gap="xs" wrap="nowrap">
              <ActionIcon
                size="xs"
                variant="subtle"
                onClick={() => toggleExpanded(`mcp-${source.name}`)}
              >
                {expanded.has(`mcp-${source.name}`) ? (
                  <IconChevronDown size={12} />
                ) : (
                  <IconChevronRight size={12} />
                )}
              </ActionIcon>
              <Text size="sm" fw={500}>
                {source.name}
              </Text>
            </Group>
            <Badge size="xs" color="grape" variant="light">
              mcp
            </Badge>
          </Group>
          <Collapse in={expanded.has(`mcp-${source.name}`)}>
            <Stack gap={2} mt="xs">
              <Text size="xs" c="dimmed">
                URL: {source.url}
              </Text>
              <Text size="xs" c="dimmed">
                Transport: {source.transport}
              </Text>
            </Stack>
          </Collapse>
        </Paper>
      ))}

      {/* Empty state */}
      {!loading && status !== null && !hasItems && (
        <Text size="xs" c="dimmed" ta="center">
          No CLI tools configured. Use /api-add or /mcp-add in chat.
        </Text>
      )}
    </Stack>
  );
}
