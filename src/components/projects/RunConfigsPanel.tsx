/**
 * RunConfigsPanel — list, add, start, and stop run configurations for a project.
 * Displayed as a standalone panel; wired into ProjectDetail in Task 21.
 */

import { useCallback, useEffect, useState } from "react";
import { Button, Card, Group, Stack, Text } from "@bonobo/ui";
import { apiFetch } from "../../services/api";
import { useRunnersStore, type RunnerSnapshot } from "../../stores/runnersStore";
import styles from "./RunConfigsPanel.module.css";

interface RunConfig {
  id: string;
  name: string;
  command: string;
  framework?: string;
  env: Record<string, string>;
}

interface Suggestion {
  name: string;
  command: string;
  framework?: string;
  reason: string;
}

export interface RunConfigsPanelProps {
  projectId: string;
  onSelectRunner?: (rid: string | null) => void;
}

export function RunConfigsPanel({ projectId, onSelectRunner }: RunConfigsPanelProps) {
  const [configs, setConfigs] = useState<RunConfig[]>([]);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const runners = useRunnersStore((s) => s.byProject[projectId] ?? {});

  const reload = useCallback(async () => {
    const [configsRes, sugRes, runnersRes] = await Promise.all([
      apiFetch(`/api/projects/${projectId}/run-configs`),
      apiFetch(`/api/projects/${projectId}/run-configs/suggestions`),
      apiFetch(`/api/projects/${projectId}/runners`),
    ]);
    setConfigs((await configsRes.json()) as RunConfig[]);
    const sugBody = (await sugRes.json()) as { suggestions: Suggestion[] };
    setSuggestions(sugBody.suggestions);
    const live = (await runnersRes.json()) as RunnerSnapshot[];
    useRunnersStore.getState().setAllForProject(projectId, live);
  }, [projectId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const addSuggestion = async (s: Suggestion) => {
    await apiFetch(`/api/projects/${projectId}/run-configs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: s.name,
        command: s.command,
        framework: s.framework,
        env: {},
      }),
    });
    void reload();
  };

  const startRunner = async (configId: string) => {
    const res = await apiFetch(`/api/projects/${projectId}/runners`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ configId }),
    });
    if (!res.ok) return;
    const runner = (await res.json()) as RunnerSnapshot;
    useRunnersStore.getState().upsertRunner(projectId, runner);
    onSelectRunner?.(runner.rid);
  };

  const stopRunner = async (rid: string) => {
    await apiFetch(`/api/projects/${projectId}/runners/${rid}`, { method: "DELETE" });
    useRunnersStore.getState().removeRunner(projectId, rid);
    onSelectRunner?.(null);
  };

  const deleteConfig = async (cid: string) => {
    await apiFetch(`/api/projects/${projectId}/run-configs/${cid}`, { method: "DELETE" });
    void reload();
  };

  return (
    <Stack className={styles.root} gap="sm">
      {suggestions.length > 0 && (
        <Card withBorder padding="sm">
          <Text fw={500} size="sm" mb="xs">Detected configurations</Text>
          <Stack gap="xs">
            {suggestions.map((s, i) => (
              <Group key={`${s.framework ?? "unknown"}-${i}`} justify="space-between" gap="xs">
                <Text size="sm" className={styles.cmdLabel}>
                  <strong>{s.framework}</strong>:{" "}
                  <code className={styles.cmdCode}>{s.command}</code>
                  <Text component="span" size="xs" c="dimmed"> ({s.reason})</Text>
                </Text>
                <Button size="xs" variant="light" onClick={() => void addSuggestion(s)}>Add</Button>
              </Group>
            ))}
          </Stack>
        </Card>
      )}

      {configs.length === 0 && suggestions.length === 0 && (
        <Text c="dimmed" size="sm" ta="center" py="md">
          No run configurations yet. Detection found nothing — add one manually if you want.
        </Text>
      )}

      {configs.map((c) => {
        const runner = Object.values(runners).find((r) => r.configId === c.id);
        return (
          <Card key={c.id} withBorder padding="sm">
            <Group justify="space-between" wrap="nowrap">
              <Stack gap={4} className={styles.cmdLabel}>
                <Text fw={500} size="sm">{c.name}</Text>
                <code className={styles.cmdCode}>{c.command}</code>
                {c.framework && (
                  <Text size="xs" c="dimmed">{c.framework}</Text>
                )}
              </Stack>
              <Group gap="xs" wrap="nowrap">
                {runner ? (
                  <>
                    <Text
                      size="xs"
                      c={
                        runner.status === "running"
                          ? "green"
                          : runner.status === "crashed"
                            ? "red"
                            : "yellow"
                      }
                    >
                      {runner.status}
                    </Text>
                    <Button
                      size="xs"
                      color="red"
                      variant="light"
                      onClick={() => void stopRunner(runner.rid)}
                    >
                      Stop
                    </Button>
                  </>
                ) : (
                  <>
                    <Button size="xs" onClick={() => void startRunner(c.id)}>Start</Button>
                    <Button
                      size="xs"
                      variant="subtle"
                      color="red"
                      onClick={() => void deleteConfig(c.id)}
                    >
                      Delete
                    </Button>
                  </>
                )}
              </Group>
            </Group>
          </Card>
        );
      })}
    </Stack>
  );
}
