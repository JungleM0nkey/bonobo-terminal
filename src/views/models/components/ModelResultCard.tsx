import { useEffect, useState } from "react";
import {
  ActionIcon,
  Anchor,
  Button,
  PresetCard,
  Stack,
  Tooltip,
} from "@bonobo/ui";
import { IconChevronDown, IconDownload, IconHeart } from "@tabler/icons-react";
import type {
  HFSearchResult,
  InstalledModel,
  UpdateStatus,
} from "@bonobo/shared-schemas";
import { apiGetRepoTree } from "../../../services/modelPortalApi.js";
import { AuthorAvatar } from "./AuthorAvatar.js";
import { QuantPickerRow } from "./QuantPickerRow.js";

interface Props {
  result: HFSearchResult;
  installed: InstalledModel[];
  updates: UpdateStatus[];
  freeVramMB: number | null;
}

function compactCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 10_000 ? 0 : 1)}K`;
  return String(n);
}

export function ModelResultCard({ result, installed, updates, freeVramMB }: Props) {
  const [expanded, setExpanded] = useState(false);
  const [sizes, setSizes] = useState<Record<string, number>>({});

  // Lazy size hydration: HF's /api/models search endpoint only returns
  // `{rfilename}` (no size). We fetch the repo tree on first expand to
  // populate sizes for FITS/TIGHT/WON'T FIT classification + display.
  useEffect(() => {
    if (!expanded || Object.keys(sizes).length > 0) return;
    let cancelled = false;
    apiGetRepoTree(result.id)
      .then(({ data }) => {
        if (cancelled) return;
        const map: Record<string, number> = {};
        for (const f of data) {
          map[f.rfilename] = f.lfs?.size ?? f.size;
        }
        setSizes(map);
      })
      .catch(() => { /* silent — fallback shows "—" for size */ });
    return () => { cancelled = true; };
  }, [expanded, result.id, sizes]);

  const anyInstalled = installed.some((i) => i.repoId === result.id);
  const hasUpdate = updates.some((u) => u.repoId === result.id && u.hasUpdate);
  const isGated = result.gated !== false;

  // HF's search API returns `author: ""` for most results — the canonical
  // owner name lives in the `id` ("owner/repo"). Fall back to id-split so
  // the avatar + description always have something to render.
  const ownerName = result.author || result.id.split("/")[0];

  const descriptionText = result.tags.length > 0
    ? `${ownerName} · ${result.tags.slice(0, 6).join(" · ")}`
    : ownerName;

  return (
    <PresetCard.Card variant={hasUpdate ? "attention" : "filled"}>
      <PresetCard.Header>
        <PresetCard.Title>
          <AuthorAvatar author={ownerName} size={20} />
          <span style={{ marginLeft: 8 }}>{result.id}</span>
          {hasUpdate && <PresetCard.Badge color="yellow">UPDATE AVAILABLE</PresetCard.Badge>}
          {anyInstalled && !hasUpdate && <PresetCard.Badge color="blue">INSTALLED</PresetCard.Badge>}
          {isGated && <PresetCard.Badge color="gray">GATED</PresetCard.Badge>}
        </PresetCard.Title>
        <PresetCard.Meta>
          <PresetCard.MetaItem>
            <Tooltip label={`${result.downloads.toLocaleString()} downloads`} position="top">
              <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                <IconDownload size={12} aria-hidden />
                {compactCount(result.downloads)}
              </span>
            </Tooltip>
          </PresetCard.MetaItem>
          <PresetCard.MetaItem>
            <Tooltip label={`${result.likes.toLocaleString()} likes`} position="top">
              <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                <IconHeart size={12} aria-hidden />
                {compactCount(result.likes)}
              </span>
            </Tooltip>
          </PresetCard.MetaItem>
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
          <Tooltip label={expanded ? "Hide files" : `View ${result.siblings.length} files`} position="top">
            <ActionIcon
              variant="subtle"
              size="sm"
              aria-label={expanded ? "Hide files" : "View files"}
              aria-expanded={expanded}
              onClick={() => setExpanded((v) => !v)}
              style={{
                transform: expanded ? "rotate(180deg)" : "rotate(0deg)",
                transition: "transform 120ms ease",
              }}
            >
              <IconChevronDown size={14} />
            </ActionIcon>
          </Tooltip>
        )}
      </PresetCard.Header>

      <PresetCard.Description>{descriptionText}</PresetCard.Description>

      <PresetCard.Expanded open={expanded}>
        <Stack gap={0} style={{ marginTop: 6 }}>
          {result.siblings.map((s) => (
            <QuantPickerRow
              key={s.rfilename}
              sibling={s}
              repoId={result.id}
              freeVramMB={freeVramMB}
              sizeOverride={sizes[s.rfilename]}
            />
          ))}
        </Stack>
      </PresetCard.Expanded>
    </PresetCard.Card>
  );
}
