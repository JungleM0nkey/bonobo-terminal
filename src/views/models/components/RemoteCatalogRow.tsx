import { Button, PresetCard, SquareToggle, Tooltip } from "@bonobo/ui";
import { IconAlertTriangle, IconBrain, IconCoin, IconEye, IconTag, IconTool } from "@tabler/icons-react";
import type { RemoteModel, RemoteProvider } from "@bonobo/shared-schemas";
import { AuthorAvatar } from "./AuthorAvatar.js";
import { ProviderAvatar } from "./ProviderAvatar.js";
import { ContextBadge } from "../../../components/shared/ContextBadge.js";
import classes from "./RemoteCatalogRow.module.css";

/** HF author identifier syntax (must match server-side validateAuthor). */
const HF_OWNER_RE = /^[a-zA-Z0-9][a-zA-Z0-9_\-.]{0,99}$/;

/** If the modelId is shaped `owner/repo` and `owner` is a valid HF
 *  identifier, return the owner so we can reuse the HF avatar pipeline.
 *  Otherwise return null and callers fall back to the provider avatar. */
function extractHfOwner(modelId: string): string | null {
  const slash = modelId.indexOf("/");
  if (slash <= 0) return null;
  const owner = modelId.slice(0, slash);
  return HF_OWNER_RE.test(owner) ? owner : null;
}

interface RemoteCatalogRowProps {
  model: RemoteModel;
  provider: RemoteProvider;
  onToggle: (modelId: string, nextEnabled: boolean) => void;
  /** Replacement model when this one is deprecated and a replacement exists.
   *  Renders an inline "Use replacement" button. */
  replacement?: RemoteModel | null;
  /** Called when the user clicks "Use replacement". */
  onUseReplacement?: (modelId: string) => void;
  busy?: boolean;
  replacementBusy?: boolean;
}

function formatPricing(
  pricing: RemoteModel["capabilities"]["pricing"],
): { short: string; full: string } | null {
  if (!pricing) return null;
  const inP = pricing.inputPerMillion;
  const outP = pricing.outputPerMillion;
  if (inP == null && outP == null) return null;
  const fmt = (n: number | null): string => (n == null ? "?" : `$${n.toFixed(2)}`);
  return {
    short: `${fmt(inP)}/${fmt(outP)}`,
    full: `${fmt(inP)} per 1M input · ${fmt(outP)} per 1M output`,
  };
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
  onToggle,
  replacement = null,
  onUseReplacement,
  busy = false,
  replacementBusy = false,
}: RemoteCatalogRowProps) {
  const isEnabled = model.enabled;
  const isDeprecated = model.deprecated;
  const isInferred = model.capabilitySource === "fallback";
  const pricing = formatPricing(model.capabilities.pricing);
  const hfOwner = extractHfOwner(model.modelId);

  const handleToggle = (event: React.ChangeEvent<HTMLInputElement>): void => {
    onToggle(model.modelId, event.target.checked);
  };

  const stopClick = (e: React.SyntheticEvent): void => {
    e.stopPropagation();
  };

  return (
    <div
      className={`${classes.wrapper}${isEnabled ? ` ${classes.wrapperEnabled}` : ""}${
        isDeprecated ? ` ${classes.wrapperDeprecated}` : ""
      }`}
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
            <SquareToggle
              checked={isEnabled}
              onChange={handleToggle}
              disabled={busy}
              size="sm"
              aria-label={`${isEnabled ? "Disable" : "Enable"} ${model.displayLabel}`}
            />
          </div>
        </PresetCard.Header>

        <PresetCard.Description>
          <span className={classes.modelId}>{model.modelId}</span>
          {model.description && (
            <>
              {" — "}
              {model.description}
            </>
          )}
        </PresetCard.Description>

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
          {model.capabilities.supportsTools && (
            <Tooltip label="Tool use">
              <span className={classes.iconChip} aria-label="Tool use">
                <IconTool size={11} />
              </span>
            </Tooltip>
          )}
          {model.capabilities.supportsVision && (
            <Tooltip label="Vision input">
              <span className={classes.iconChip} aria-label="Vision">
                <IconEye size={11} />
              </span>
            </Tooltip>
          )}
          {model.capabilities.supportsThinking && (
            <Tooltip label="Reasoning / thinking">
              <span className={classes.iconChip} aria-label="Thinking">
                <IconBrain size={11} />
              </span>
            </Tooltip>
          )}
          {isInferred && (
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
              onClick={() => onUseReplacement(replacement.modelId)}
              loading={replacementBusy}
              disabled={busy || replacementBusy}
            >
              Use replacement
            </Button>
          </div>
        )}
      </PresetCard.Card>
    </div>
  );
}
