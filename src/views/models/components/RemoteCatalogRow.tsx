import { useState } from "react";
import { ActionIcon, Button, PresetCard, SquareToggle, Tooltip } from "@bonobo/ui";
import {
  IconAlertTriangle,
  IconCoin,
  IconInfoCircle,
  IconTag,
} from "@tabler/icons-react";
import {
  capabilitiesFromRemoteModel,
  capabilitiesToTags,
  type RemoteModel,
  type RemoteProvider,
} from "@bonobo/shared-schemas";
import { useRemoteModelsStore } from "../../../stores/remoteModelsStore.js";
import { AuthorAvatar } from "./AuthorAvatar.js";
import { ProviderAvatar } from "./ProviderAvatar.js";
import { CapabilityIcon, TAG_LABEL } from "./capabilityBadge.js";
import { ContextBadge } from "../../../components/shared/ContextBadge.js";
import { ActivationConfirm } from "../../../components/shared/ActivationConfirm.js";
import { extractHfOwner, formatPricing } from "./remoteModelUtils.js";
import classes from "./RemoteCatalogRow.module.css";

/**
 * Activation mode for the row. Two surfaces consume this:
 *  - Models > Remote catalog list → `toggle` (enable/disable a model).
 *  - Settings drawer "Remote mode" → `select` (click row to make this preset
 *    the active model; show ACTIVE badge + loading bar during swap).
 */
export type RemoteCatalogRowActivation =
  | {
      kind: "toggle";
      busy?: boolean;
      onToggle: (modelId: string, nextEnabled: boolean) => void;
    }
  | {
      kind: "select";
      isActive: boolean;
      isLoading: boolean;
      disabled: boolean;
      onSelect: (modelId: string) => void;
    };

interface RemoteCatalogRowProps {
  model: RemoteModel;
  provider: RemoteProvider;
  /** Replacement model when this one is deprecated and a replacement exists.
   *  Renders an inline "Use replacement" button. */
  replacement?: RemoteModel | null;
  /** Called when the user clicks "Use replacement". */
  onUseReplacement?: (modelId: string) => void;
  replacementBusy?: boolean;
  /** Row primary action. Defaults to a toggle wired via the legacy
   *  `onToggle`/`busy` props for back-compat with `RemoteCatalogPanel`.
   *  Pass `{ kind: "select", ... }` to render the slideout activation UX. */
  activation?: RemoteCatalogRowActivation;
  /** Slideout-style tightening (less vertical padding, smaller gap).
   *  Width is unchanged; only the row's internal whitespace contracts. */
  compact?: boolean;
  // ─── Back-compat aliases for the legacy toggle API ─────────────
  onToggle?: (modelId: string, nextEnabled: boolean) => void;
  busy?: boolean;
}

/**
 * One row in the remote-catalog list. Adopts the same `<PresetCard>` slots
 * used by `LocalModelCard` and `ModelResultCard` so the three Models-tab
 * surfaces share a visual language: avatar in title, capability chips +
 * `<ContextBadge>` in meta, action affordance on the right.
 */
export function RemoteCatalogRow({
  model,
  provider,
  replacement = null,
  onUseReplacement,
  replacementBusy = false,
  activation,
  compact = false,
  onToggle,
  busy = false,
}: RemoteCatalogRowProps) {
  // Resolve activation: explicit prop wins; otherwise derive a toggle-mode
  // activation from the legacy `onToggle`/`busy` props so existing callers
  // (RemoteCatalogPanel) keep working unchanged.
  const resolvedActivation: RemoteCatalogRowActivation = activation
    ?? { kind: "toggle", onToggle: onToggle ?? (() => {}), busy };
  const isSelectMode = resolvedActivation.kind === "select";
  const isActive = isSelectMode && resolvedActivation.isActive;
  const isLoading = isSelectMode && resolvedActivation.isLoading;
  const isInteractive =
    isSelectMode
    && !resolvedActivation.disabled
    && !resolvedActivation.isActive
    && !resolvedActivation.isLoading;

  const isEnabled = model.enabled;
  const isDeprecated = model.deprecated;
  const isInferred = model.capabilitySource === "fallback";
  const pricing = formatPricing(model.capabilities.pricing);
  const hfOwner = extractHfOwner(model.modelId);
  // Derive the full 8-tag capability set so the row shows everything the
  // sidebar facets filter against — earlier the row only rendered the 3
  // provider-declared booleans (tools/vision/thinking) which left
  // coding/agentic/moe/reasoning/uncensored invisible even when the
  // sidebar count showed them.
  const tags = capabilitiesToTags(
    capabilitiesFromRemoteModel({
      modelId: model.modelId,
      displayLabel: model.displayLabel,
      description: model.description,
      supportsVision: model.capabilities.supportsVision,
      supportsTools: model.capabilities.supportsTools,
      supportsThinking: model.capabilities.supportsThinking,
    }),
  );

  const handleToggle = (event: React.ChangeEvent<HTMLInputElement>): void => {
    if (resolvedActivation.kind !== "toggle") return;
    resolvedActivation.onToggle(model.modelId, event.target.checked);
  };

  const stopClick = (e: React.SyntheticEvent): void => {
    e.stopPropagation();
  };

  // Pending activation confirmation — render `<ActivationConfirm>` over
  // the row instead of selecting the preset immediately, so a stray click
  // can't trigger a remote swap.
  const [pendingActivation, setPendingActivation] = useState(false);
  const openModelDetail = useRemoteModelsStore((s) => s.openModelDetail);

  const handleWrapperClick = (): void => {
    if (!isInteractive || resolvedActivation.kind !== "select") return;
    setPendingActivation(true);
  };
  const handleConfirmActivation = (): void => {
    setPendingActivation(false);
    if (resolvedActivation.kind === "select") {
      resolvedActivation.onSelect(model.modelId);
    }
  };
  const handleWrapperKey = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (!isInteractive) return;
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    handleWrapperClick();
  };

  const ariaLabel = isSelectMode
    ? isActive
      ? `${model.displayLabel} (active)`
      : `Activate ${model.displayLabel}`
    : undefined;

  return (
    <div
      className={`${classes.wrapper}${isEnabled && !isSelectMode ? ` ${classes.wrapperEnabled}` : ""}${
        isDeprecated ? ` ${classes.wrapperDeprecated}` : ""
      }`}
      role={isInteractive ? "button" : undefined}
      tabIndex={isInteractive ? 0 : undefined}
      onClick={isInteractive ? handleWrapperClick : undefined}
      onKeyDown={isInteractive ? handleWrapperKey : undefined}
      aria-label={ariaLabel}
      aria-disabled={isSelectMode && resolvedActivation.disabled ? true : undefined}
      data-active={isActive || undefined}
      data-disabled={isSelectMode && resolvedActivation.disabled ? true : undefined}
      data-compact={compact || undefined}
    >
      <PresetCard.Card>
        <PresetCard.Header>
          <PresetCard.Title>
            {hfOwner ? (
              <AuthorAvatar author={hfOwner} size={20} />
            ) : (
              <ProviderAvatar provider={provider} size={20} />
            )}
            <span className={classes.label} title={model.displayLabel}>
              {model.displayLabel}
            </span>
            {isDeprecated && (
              <Tooltip
                label={
                  model.replacedBy
                    ? `Deprecated. Replaced by ${model.replacedBy}.`
                    : "Deprecated by provider."
                }
              >
                <span className={classes.deprecatedChip}>
                  <IconAlertTriangle size={10} />
                  DEPRECATED
                </span>
              </Tooltip>
            )}
          </PresetCard.Title>

          <div
            className={classes.actions}
            onClick={stopClick}
            onPointerDown={stopClick}
          >
            <Tooltip label="Model info">
              <ActionIcon
                variant="subtle"
                size="sm"
                aria-label={`Model info for ${model.displayLabel}`}
                onClick={() => openModelDetail(model.providerId, model.modelId)}
              >
                <IconInfoCircle size={14} />
              </ActionIcon>
            </Tooltip>
            {resolvedActivation.kind === "toggle" ? (
              <SquareToggle
                checked={isEnabled}
                onChange={handleToggle}
                disabled={resolvedActivation.busy}
                size="sm"
                aria-label={`${isEnabled ? "Disable" : "Enable"} ${model.displayLabel}`}
              />
            ) : null}
          </div>
        </PresetCard.Header>

        {model.description && (
          <PresetCard.Description>{model.description}</PresetCard.Description>
        )}

        <PresetCard.Tags>
          <ContextBadge value={model.capabilities.contextLength} />
          {pricing && (
            <Tooltip label={pricing.full}>
              <span className={classes.metaChip}>
                <IconCoin size={11} />
                {pricing.short}
              </span>
            </Tooltip>
          )}
          {model.capabilities.tier && (
            <Tooltip label={`Tier: ${model.capabilities.tier}`}>
              <span className={classes.metaChip}>
                <IconTag size={11} />
                {model.capabilities.tier}
              </span>
            </Tooltip>
          )}
          {tags.map((tag) => (
            <Tooltip key={tag} label={TAG_LABEL[tag]}>
              <span className={classes.capChip}>
                <CapabilityIcon tag={tag} size={11} />
              </span>
            </Tooltip>
          ))}
          {isInferred && !compact && (
            <Tooltip label="Capabilities inferred from model name; provider did not declare them">
              <span className={`${classes.metaChip} ${classes.metaChipInferred}`}>
                inferred
              </span>
            </Tooltip>
          )}
        </PresetCard.Tags>

        {isDeprecated && replacement && !replacement.enabled && onUseReplacement && (
          <div className={classes.replacementHint}>
            <span>
              Replacement available: <code>{replacement.modelId}</code>
            </span>
            <Button
              variant="outline"
              size="xs"
              onClick={(e) => {
                stopClick(e);
                onUseReplacement(replacement.modelId);
              }}
              loading={replacementBusy}
              disabled={
                (resolvedActivation.kind === "toggle" && resolvedActivation.busy)
                  || replacementBusy
              }
            >
              Use replacement
            </Button>
          </div>
        )}

        {isLoading && <div className={classes.loadingBar} aria-hidden />}
      </PresetCard.Card>
      {pendingActivation && (
        <ActivationConfirm
          modelLabel={model.displayLabel}
          onConfirm={handleConfirmActivation}
          onCancel={() => setPendingActivation(false)}
        />
      )}
    </div>
  );
}
