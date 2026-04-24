import { useState } from "react";
import {
  Anchor,
  Button,
  Divider,
  PresetCard,
  Stack,
  Text,
} from "@bonobo/ui";
import type {
  HFSearchResult,
  InstalledModel,
  UpdateStatus,
} from "@bonobo/shared-schemas";
import { QuantPickerRow } from "./QuantPickerRow.js";

interface Props {
  result: HFSearchResult;
  installed: InstalledModel[];
  updates: UpdateStatus[];
  freeVramMB: number | null;
}

export function ModelResultCard({ result, installed, updates, freeVramMB }: Props) {
  const [expanded, setExpanded] = useState(false);

  const anyInstalled = installed.some((i) => i.repoId === result.id);
  const hasUpdate = updates.some((u) => u.repoId === result.id && u.hasUpdate);
  const isGated = result.gated !== false;

  const descriptionText = result.tags.length > 0
    ? `${result.author} · ${result.tags.slice(0, 6).join(" · ")}`
    : result.author;

  return (
    <PresetCard.Card variant={hasUpdate ? "attention" : "filled"}>
      <PresetCard.Header>
        <PresetCard.Title>
          {result.id}
          {hasUpdate && <PresetCard.Badge color="yellow">UPDATE AVAILABLE</PresetCard.Badge>}
          {anyInstalled && !hasUpdate && <PresetCard.Badge color="blue">INSTALLED</PresetCard.Badge>}
          {isGated && <PresetCard.Badge color="gray">GATED</PresetCard.Badge>}
        </PresetCard.Title>
        <PresetCard.Meta>
          <PresetCard.MetaItem>{result.downloads.toLocaleString()} downloads</PresetCard.MetaItem>
          <PresetCard.MetaItem>{result.likes.toLocaleString()} likes</PresetCard.MetaItem>
        </PresetCard.Meta>
        {isGated ? (
          <Anchor
            href={`https://huggingface.co/${result.id}`}
            target="_blank"
            rel="noreferrer"
          >
            <Button variant="subtle" size="xs">Accept on HF</Button>
          </Anchor>
        ) : (
          <Button
            variant="subtle"
            size="xs"
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? "Hide files" : "View files"}
          </Button>
        )}
      </PresetCard.Header>

      <PresetCard.Description>{descriptionText}</PresetCard.Description>

      <PresetCard.Expanded open={expanded}>
        <Divider style={{ margin: "8px 0" }} />
        <Stack gap={4}>
          <Text size="xs" c="dimmed">
            QUANTIZATIONS — {result.siblings.length} files
          </Text>
          {result.siblings.map((s) => (
            <QuantPickerRow
              key={s.rfilename}
              sibling={s}
              repoId={result.id}
              freeVramMB={freeVramMB}
            />
          ))}
        </Stack>
      </PresetCard.Expanded>
    </PresetCard.Card>
  );
}
