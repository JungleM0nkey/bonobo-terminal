import { useEffect, useState } from "react";
import { Select } from "@bonobo/ui";
import { Badge, Group } from "@bonobo/ui";
import { formatRelativeTime } from "@bonobo/ui";
import { listReleases, type ResolveMode, type ReleaseSummary } from "./remoteResolver";

interface Props {
  mode: ResolveMode;
  onChange: (mode: ResolveMode) => void;
  disabled?: boolean;
  activeVersion?: string;
}

export function VersionDropdown({ mode, onChange, disabled, activeVersion }: Props) {
  const [releases, setReleases] = useState<ReleaseSummary[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (disabled) return;
    listReleases()
      .then(setReleases)
      .catch((e) => setError(String(e.message ?? e)));
  }, [disabled]);

  const options = [
    { value: "latest", label: "latest" },
    ...releases.map((r) => ({
      value: `tag:${r.tag}`,
      label: `${r.tag} · ${formatRelativeTime(new Date(r.publishedAt).getTime())}`,
    })),
  ];

  const selectedValue =
    mode === "latest"
      ? "latest"
      : typeof mode === "object"
        ? `tag:${mode.tag}`
        : "";

  return (
    <Group gap="xs">
      <Select
        size="xs"
        w={220}
        data={options}
        value={selectedValue}
        disabled={disabled || !!error}
        onChange={(v) => {
          if (!v) return;
          if (v === "latest") onChange("latest");
          else if (v.startsWith("tag:")) onChange({ tag: v.slice(4) });
        }}
        placeholder={error ?? "Loading…"}
      />
      {activeVersion && (
        <Badge size="sm" variant="light" color="gray">
          {activeVersion}
        </Badge>
      )}
      {disabled && (
        <Badge size="sm" variant="filled" color="orange">
          local
        </Badge>
      )}
    </Group>
  );
}
