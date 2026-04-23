import { useState } from "react";
import {
  Anchor,
  Badge,
  Button,
  Card,
  Collapse,
  Divider,
  Group,
  Stack,
  Text,
} from "@bonobo/ui";
import type {
  HFSearchResult,
  InstalledModel,
  UpdateStatus,
} from "../../../types/modelPortal.js";
import { QuantPickerRow } from "./QuantPickerRow.js";
import classes from "./ModelResultCard.module.css";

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

  const cardClass = hasUpdate
    ? `${classes.card} ${classes.cardUpdate}`
    : anyInstalled
      ? `${classes.card} ${classes.cardInstalled}`
      : classes.card;

  return (
    <Card className={cardClass}>
      <Stack gap="xs">
        <Group justify="space-between" wrap="nowrap">
          <Stack gap={2}>
            <Group gap="xs">
              <Text fw={500}>{result.id}</Text>
              {hasUpdate && (
                <Badge color="yellow" variant="light">
                  UPDATE AVAILABLE
                </Badge>
              )}
              {anyInstalled && !hasUpdate && (
                <Badge color="blue" variant="light">
                  INSTALLED
                </Badge>
              )}
              {isGated && (
                <Badge color="gray" variant="light">
                  GATED
                </Badge>
              )}
            </Group>
            <Text size="xs" className={classes.metaLine}>
              {result.author} · {result.downloads.toLocaleString()} downloads ·{" "}
              {result.likes.toLocaleString()} likes
            </Text>
          </Stack>
          {isGated ? (
            <Anchor
              href={`https://huggingface.co/${result.id}`}
              target="_blank"
              rel="noreferrer"
            >
              <Button variant="subtle" size="xs">
                Accept on HF
              </Button>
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
        </Group>

        {result.tags.length > 0 && (
          <Text size="xs" className={classes.metaLine} truncate>
            {result.tags.slice(0, 6).join(" · ")}
          </Text>
        )}

        <Collapse in={expanded}>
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
        </Collapse>
      </Stack>
    </Card>
  );
}
