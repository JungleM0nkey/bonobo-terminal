import { useState, type ReactNode } from "react";
import {
  ActionIcon,
  PresetCard,
  Tooltip,
  formatBytes,
} from "@bonobo/ui";
import { ActivationConfirm } from "./ActivationConfirm.js";
import {
  IconBrain,
  IconBulb,
  IconCode,
  IconEye,
  IconExclamationCircle,
  IconInfoCircle,
  IconLayersIntersect,
  IconPlayerPlayFilled,
  IconRobot,
  IconTool,
  IconTrash,
} from "@tabler/icons-react";
import type { InstalledModel } from "@bonobo/shared-schemas";
import {
  extractTags,
  type ModelPreset,
  type PresetTag,
} from "../settings/models/modelPanelTypes.js";
import { ModelAvatar } from "./ModelAvatar.js";
import { ContextBadge } from "./ContextBadge.js";
import { totalBytes, primaryRepoId } from "./localModelGroups.js";
import classes from "./LocalModelCard.module.css";

interface Props {
  preset: ModelPreset;
  installedFiles: InstalledModel[];
  /** Surface-aware actions/affordances. */
  surface: "settings" | "models";

  // Settings-only signal channels (ignored on the Models surface)
  isActive?: boolean;
  isLoading?: boolean;

  /** Latest measured t/s for this preset (per `/api/llama/speed-tests/latest`).
   *  When undefined, the t/s pill is hidden. */
  measuredSpeed?: number;

  /** Click target for both the body and (on the Settings surface) the
   *  explicit details icon button. Receives the preset's primary repoId.
   *  Suppressed when the preset has no installed files. */
  onOpenDetail: (repoId: string) => void;
  /** Settings only: explicit swap. Surface receives the preset id. */
  onActivate?: (presetId: string) => void;
  /** Settings only: when true, suppress the play button on this card
   *  regardless of isActive. Use for the active preset row where the
   *  ResourceBar below it owns the start affordance — without this flag the
   *  card would show a duplicate play when the model is stopped. Inactive
   *  cards never set this (their play button means "swap to me"). */
  suppressPlayButton?: boolean;
  /** Both surfaces. Caller renders the confirmation modal. */
  onDelete: (preset: ModelPreset, files: InstalledModel[]) => void;
  /** When true, suppress the inline delete affordance. Used by the delete
   *  confirmation modal where the card is purely a preview. */
  hideDelete?: boolean;
}

const TAG_ICON: Record<PresetTag, ReactNode> = {
  thinking: <IconBrain size={11} stroke={1.6} />,
  coding: <IconCode size={11} stroke={1.6} />,
  reasoning: <IconBulb size={11} stroke={1.6} />,
  "tool use": <IconTool size={11} stroke={1.6} />,
  agentic: <IconRobot size={11} stroke={1.6} />,
  uncensored: <IconExclamationCircle size={11} stroke={1.6} />,
  moe: <IconLayersIntersect size={11} stroke={1.6} />,
  vision: <IconEye size={11} stroke={1.6} />,
};

const TAG_TONE: Record<PresetTag, string> = {
  thinking: "violet",
  coding: "green",
  reasoning: "orange",
  "tool use": "cyan",
  agentic: "pink",
  uncensored: "red",
  moe: "yellow",
  vision: "teal",
};

/** Stop click + pointerdown bubbling so action icons don't briefly transfer
 *  focus to the wrapper (Mantine ActionIcon focuses on mousedown). */
function stopClick(e: React.SyntheticEvent): void {
  e.stopPropagation();
}

export function LocalModelCard({
  preset,
  installedFiles,
  surface,
  isActive = false,
  isLoading = false,
  measuredSpeed,
  onOpenDetail,
  onActivate,
  suppressPlayButton = false,
  onDelete,
  hideDelete = false,
}: Props) {
  const repoId = primaryRepoId(installedFiles);
  const sizeBytes = totalBytes(installedFiles);
  const fileCount = installedFiles.length;

  // Pick a representative file's GGUF metadata for the description line —
  // split-GGUF parts share the same model so any file's metadata works; for
  // 0-file presets (preset registered but file missing on disk) we fall
  // back to whatever the preset itself can tell us.
  const sample = installedFiles[0];
  const arch = sample?.ggufMetadata.architecture;
  const quant = sample?.ggufMetadata.quantization;
  const ctxValue = preset.contextSize ?? sample?.ggufMetadata.contextLength;

  const tags = extractTags(preset);
  // `data-active` on the wrapper drives the leading-edge stripe and the
  // capability-tag colorization. The dedicated "ACTIVE" pill in the meta
  // row was removed — the stripe + the running loading bar already
  // communicate active state without an extra text label.
  const isActiveSettingsRow = surface === "settings" && isActive;
  // On the settings surface, the card body is the activate affordance —
  // clicking an inactive card swaps llama-server to it (which surfaces the
  // ResourceBar below). The header play icon would be a duplicate, so it's
  // only used on the Models surface (where body click opens the detail
  // window). `suppressPlayButton` still fully hides it for the active row.
  const showActivateBtn =
    surface !== "settings"
    && !isActive
    && !suppressPlayButton
    && Boolean(onActivate);
  const showDetailsBtn = surface === "settings" && Boolean(repoId);
  const showLoadingBar = surface === "settings" && isLoading;

  // Pending activation confirmation. On settings clicks for an inactive
  // preset, we render `<ActivationConfirm>` over the card instead of
  // swapping llama-server immediately, so a stray click can't kick off
  // a heavy load cycle.
  const [pendingActivation, setPendingActivation] = useState(false);

  // Body click target depends on surface:
  //  - Models: open the detail window (existing behavior).
  //  - Settings: stage a swap-llama-server confirm overlay. Active cards
  //    open detail so users can still get to quants/tuning from the
  //    providers tab.
  const handleBodyClick = () => {
    if (surface === "settings") {
      if (!isActive && !isLoading && onActivate) {
        setPendingActivation(true);
      } else if (repoId) {
        onOpenDetail(repoId);
      }
      return;
    }
    if (repoId) onOpenDetail(repoId);
  };

  const handleConfirmActivation = () => {
    setPendingActivation(false);
    if (onActivate) onActivate(preset.id);
  };

  const handleBodyKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    handleBodyClick();
  };

  const isInteractive = surface === "settings" ? Boolean(onActivate) || Boolean(repoId) : Boolean(repoId);

  const ariaLabel =
    surface === "settings" && !isActive && onActivate
      ? `Activate ${preset.label}`
      : repoId
        ? `Open details for ${preset.label} (${repoId})`
        : preset.label;

  // Description: assemble from whatever's known. Each segment is appended
  // only when non-empty so we never show double bullets / trailing dots.
  const descSegments: string[] = [];
  if (repoId) descSegments.push(repoId);
  if (arch) descSegments.push(arch);
  if (quant) descSegments.push(quant);
  if (fileCount > 1) descSegments.push(`${fileCount} files`);
  const description = descSegments.join(" · ");

  return (
    <div
      className={classes.wrapper}
      role={isInteractive ? "button" : undefined}
      tabIndex={isInteractive ? 0 : undefined}
      onClick={isInteractive ? handleBodyClick : undefined}
      onKeyDown={isInteractive ? handleBodyKey : undefined}
      aria-label={isInteractive ? ariaLabel : undefined}
      data-active={isActiveSettingsRow || undefined}
      data-surface={surface}
    >
      <PresetCard.Card>
        <PresetCard.Header>
          <PresetCard.Title>
            <ModelAvatar preset={preset} size={20} />
            <span className={classes.label}>{preset.label}</span>
          </PresetCard.Title>
          <div className={classes.headerEnd}>
            <PresetCard.Meta>
              {sizeBytes > 0 && (
                <PresetCard.MetaItem>{formatBytes(sizeBytes)}</PresetCard.MetaItem>
              )}
              {measuredSpeed !== undefined && (
                <PresetCard.MetaItem color="accent">
                  {Math.round(measuredSpeed)} t/s
                </PresetCard.MetaItem>
              )}
            </PresetCard.Meta>
            <div
              className={classes.actions}
              onClick={stopClick}
              onPointerDown={stopClick}
            >
              {showActivateBtn && (
                <Tooltip label="Activate">
                  <ActionIcon
                    variant="subtle"
                    size="sm"
                    className={classes.activateBtn}
                    aria-label={`Activate ${preset.label}`}
                    onClick={() => onActivate?.(preset.id)}
                  >
                    <IconPlayerPlayFilled size={12} />
                  </ActionIcon>
                </Tooltip>
              )}
              {showDetailsBtn && repoId && (
                <Tooltip label="Details">
                  <ActionIcon
                    variant="subtle"
                    size="sm"
                    className={classes.detailsBtn}
                    aria-label={`Details for ${preset.label}`}
                    onClick={() => onOpenDetail(repoId)}
                  >
                    <IconInfoCircle size={12} />
                  </ActionIcon>
                </Tooltip>
              )}
              {surface === "models" && !hideDelete && (
                <Tooltip label="Delete">
                  <ActionIcon
                    variant="subtle"
                    size="sm"
                    className={classes.deleteBtn}
                    aria-label={`Delete ${preset.label}`}
                    onClick={() => onDelete(preset, installedFiles)}
                    disabled={installedFiles.length === 0}
                  >
                    <IconTrash size={12} />
                  </ActionIcon>
                </Tooltip>
              )}
            </div>
          </div>
        </PresetCard.Header>

        {description && (
          <PresetCard.Description>{description}</PresetCard.Description>
        )}

        {(ctxValue !== undefined || tags.length > 0) && (
          <PresetCard.Tags>
            {ctxValue !== undefined && <ContextBadge value={ctxValue} />}
            {tags.map((t) => (
              <span
                key={t}
                className={classes.tag}
                data-tone={TAG_TONE[t]}
                title={t}
              >
                {TAG_ICON[t]}
              </span>
            ))}
          </PresetCard.Tags>
        )}

        {showLoadingBar && <div className={classes.loadingBar} aria-hidden />}
      </PresetCard.Card>
      {pendingActivation && (
        <ActivationConfirm
          modelLabel={preset.label}
          onConfirm={handleConfirmActivation}
          onCancel={() => setPendingActivation(false)}
        />
      )}
    </div>
  );
}
