import {
  PresetCard,
  Tooltip,
} from "@bonobo/ui";
import { IconDownload, IconHeart } from "@tabler/icons-react";
import type {
  HFSearchResult,
  InstalledModel,
  UpdateStatus,
} from "@bonobo/shared-schemas";
import { useModelsStore } from "../../../stores/modelsStore.js";
import { useClickableCard } from "../hooks/useClickableCard.js";
import { AuthorAvatar } from "./AuthorAvatar.js";
import { CapabilityTags } from "./CapabilityTags.js";
import { capabilityTagsFor } from "./modelCapabilities.js";
import classes from "./ModelResultCard.module.css";

interface Props {
  result: HFSearchResult;
  installed: InstalledModel[];
  updates: UpdateStatus[];
  // Kept for future use (row-level FITS classification); unused now that
  // VRAM fitting lives in the detail window.
  freeVramMB: number | null;
}

function compactCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 10_000 ? 0 : 1)}K`;
  return String(n);
}

export function ModelResultCard({ result, installed, updates }: Props) {
  const openDetail = useModelsStore((s) => s.openModelDetail);

  const anyInstalled = installed.some((i) => i.repoId === result.id);
  const hasUpdate = updates.some((u) => u.repoId === result.id && u.hasUpdate);
  const isGated = result.gated !== false;
  const capabilityTags = capabilityTagsFor(result);

  // HF's search API returns `author: ""` for most results — the canonical
  // owner name lives in the `id` ("owner/repo"). Fall back to id-split so
  // the avatar + description always have something to render.
  const ownerName = result.author || result.id.split("/")[0];

  const descriptionText = result.tags.length > 0
    ? `${ownerName} · ${result.tags.slice(0, 6).join(" · ")}`
    : ownerName;

  const cardProps = useClickableCard(
    () => openDetail(result.id),
    `Open details for ${result.id}`,
  );

  return (
    <div {...cardProps}>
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
                <span className={classes.tooltipTarget}>
                  <IconDownload size={12} aria-hidden />
                  {compactCount(result.downloads)}
                </span>
              </Tooltip>
            </PresetCard.MetaItem>
            <PresetCard.MetaItem>
              <Tooltip label={`${result.likes.toLocaleString()} likes`} position="top">
                <span className={classes.tooltipTarget}>
                  <IconHeart size={12} aria-hidden />
                  {compactCount(result.likes)}
                </span>
              </Tooltip>
            </PresetCard.MetaItem>
          </PresetCard.Meta>
        </PresetCard.Header>

        <PresetCard.Description>{descriptionText}</PresetCard.Description>
        {capabilityTags.length > 0 && (
          <PresetCard.Tags>
            <CapabilityTags tags={capabilityTags} />
          </PresetCard.Tags>
        )}
      </PresetCard.Card>
    </div>
  );
}
