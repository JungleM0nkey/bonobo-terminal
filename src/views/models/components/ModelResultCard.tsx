import {
  PresetCard,
  Tooltip,
  formatRelativeTime,
} from "@bonobo/ui";
import { IconClock, IconDownload, IconHeart } from "@tabler/icons-react";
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
  /** Render index, used for a small stagger on enter-animation so the list
   *  cascades into place when search results change. Surviving cards across
   *  a result swap keep their identity (key=id) and don't re-animate. */
  index?: number;
}

function compactCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 10_000 ? 0 : 1)}K`;
  return String(n);
}

export function ModelResultCard({ result, installed, updates, index = 0 }: Props) {
  const openDetail = useModelsStore((s) => s.openModelDetail);

  const anyInstalled = installed.some((i) => i.repoId === result.id);
  const hasUpdate = updates.some((u) => u.repoId === result.id && u.hasUpdate);
  const isGated = result.gated !== false;
  const capabilityTags = capabilityTagsFor(result);

  // HF's search API returns `author: ""` for most results — the canonical
  // owner name lives in the `id` ("owner/repo"). Fall back to id-split so
  // the avatar always has something to render. We deliberately DON'T prefix
  // the description with the owner anymore: the avatar + the "owner/repo"
  // in the title already convey it, and a redundant tag below makes the
  // card read busier than it is.
  const ownerName = result.author || result.id.split("/")[0];

  const descriptionText = result.tags.length > 0
    ? result.tags.slice(0, 6).join(" · ")
    : "";

  const cardProps = useClickableCard(
    () => openDetail(result.id),
    `Open details for ${result.id}`,
  );

  return (
    <div
      {...cardProps}
      className={classes.enter}
      style={{ ...cardProps.style, animationDelay: `${Math.min(index, 10) * 25}ms` }}
    >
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
            {result.lastModified && (
              <PresetCard.MetaItem>
                <Tooltip
                  label={`Last updated ${new Date(result.lastModified).toLocaleString()}`}
                  position="top"
                >
                  <span className={classes.tooltipTarget}>
                    <IconClock size={12} aria-hidden />
                    {formatRelativeTime(new Date(result.lastModified).getTime())}
                  </span>
                </Tooltip>
              </PresetCard.MetaItem>
            )}
          </PresetCard.Meta>
        </PresetCard.Header>

        {descriptionText && (
          <PresetCard.Description>{descriptionText}</PresetCard.Description>
        )}
        {capabilityTags.length > 0 && (
          <PresetCard.Tags>
            <CapabilityTags tags={capabilityTags} />
          </PresetCard.Tags>
        )}
      </PresetCard.Card>
    </div>
  );
}
