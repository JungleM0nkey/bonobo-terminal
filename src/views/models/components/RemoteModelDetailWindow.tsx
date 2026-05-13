import { useEffect, useMemo, useRef, useState } from "react";
import {
  Anchor,
  Button,
  FloatingWindow,
  Scrollbar,
  Tooltip,
} from "@bonobo/ui";
import {
  IconAlertTriangle,
  IconCircleCheckFilled,
  IconCoin,
  IconExternalLink,
  IconGauge,
  IconRefresh,
  IconTag,
  IconTags,
} from "@tabler/icons-react";
import {
  capabilitiesFromRemoteModel,
  capabilitiesToTags,
  type RemoteModel,
  type RemoteModelDetail,
  type RemoteProvider,
} from "@bonobo/shared-schemas";
import { useRemoteModelsStore } from "../../../stores/remoteModelsStore.js";
import { AuthorAvatar } from "./AuthorAvatar.js";
import { ProviderAvatar } from "./ProviderAvatar.js";
import { CapabilityIcon, TAG_LABEL } from "./capabilityBadge.js";
import { ContextBadge } from "../../../components/shared/ContextBadge.js";
import { PanelLoading } from "../../../components/shared/PanelLoading.js";
import { extractHfOwner, formatPricing } from "./remoteModelUtils.js";
import classes from "./RemoteModelDetailWindow.module.css";

const CAPABILITY_SOURCE_LABEL: Record<RemoteModel["capabilitySource"], string> = {
  provider: "Provider-declared",
  "static-override": "Static override",
  fallback: "Inferred from name",
};

const CAPABILITY_SOURCE_TOOLTIP: Record<RemoteModel["capabilitySource"], string> = {
  provider: "Capability values came directly from the provider's catalog response.",
  "static-override":
    "Capability values came from server/data/remote-capability-overrides.json — used to patch fields a provider doesn't expose.",
  fallback:
    "No provider data; capabilities heuristically inferred from the model name. Treat with caution.",
};

/** Mounted in FloatingWindowsHost. Renders nothing when no model is selected. */
export function RemoteModelDetailWindow() {
  const key = useRemoteModelsStore((s) => s.detailRemoteKey);
  const close = useRemoteModelsStore((s) => s.closeModelDetail);
  if (!key) return null;
  return (
    <RemoteModelDetailWindowBody
      key={`${key.providerId}/${key.modelId}`}
      providerId={key.providerId}
      modelId={key.modelId}
      onClose={close}
    />
  );
}

interface BodyProps {
  providerId: RemoteModel["providerId"];
  modelId: string;
  onClose: () => void;
}

function RemoteModelDetailWindowBody({ providerId, modelId, onClose }: BodyProps) {
  const provider = useRemoteModelsStore(
    (s): RemoteProvider | undefined =>
      s.providers.find((p) => p.providerId === providerId),
  );
  const enableModel = useRemoteModelsStore((s) => s.enableModel);
  const fetchDetail = useRemoteModelsStore((s) => s.fetchModelDetail);

  // Capture the seed ONCE on first mount. Subscribing live to `.find()` over
  // store arrays would yield a fresh reference on every unrelated store
  // update, re-triggering the fetch effect and looping. The body remounts
  // (and thus re-reads the seed) when providerId/modelId change because the
  // parent passes a fresh `key` prop.
  const seedRef = useRef<RemoteModel | null>(null);
  if (seedRef.current === null) {
    const store = useRemoteModelsStore.getState();
    seedRef.current =
      store.catalogs[providerId]?.models.find((m) => m.modelId === modelId)
      ?? store.enabled.find(
        (m) => m.providerId === providerId && m.modelId === modelId,
      )
      ?? null;
  }
  const seed = seedRef.current;

  const [detail, setDetail] = useState<RemoteModelDetail | null>(
    seed ? { ...seed, enrichment: null } : null,
  );
  const [loading, setLoading] = useState(!seed);
  const [refreshing, setRefreshing] = useState(!!seed);
  const [error, setError] = useState<string | null>(null);
  const [replacementBusy, setReplacementBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    (async () => {
      try {
        const fresh = await fetchDetail(providerId, modelId);
        if (cancelled) return;
        setDetail(fresh);
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (!cancelled) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [providerId, modelId, fetchDetail]);

  const model = detail ?? seed;
  const pricing = useMemo(
    () => (model ? formatPricing(model.capabilities.pricing) : null),
    [model],
  );
  const hfOwner = useMemo(
    () => (model ? extractHfOwner(model.modelId) : null),
    [model],
  );
  const tags = useMemo(() => {
    if (!model) return [];
    return capabilitiesToTags(
      capabilitiesFromRemoteModel({
        modelId: model.modelId,
        displayLabel: model.displayLabel,
        description: model.description,
        supportsVision: model.capabilities.supportsVision,
        supportsTools: model.capabilities.supportsTools,
        supportsThinking: model.capabilities.supportsThinking,
      }),
    );
  }, [model]);

  const handleUseReplacement = async (replacementId: string): Promise<void> => {
    setReplacementBusy(true);
    try {
      await enableModel(providerId, replacementId);
    } finally {
      setReplacementBusy(false);
    }
  };

  const titleIcon = hfOwner ? (
    <AuthorAvatar author={hfOwner} size={16} />
  ) : provider ? (
    <ProviderAvatar provider={provider} size={16} />
  ) : null;

  return (
    <FloatingWindow
      className="bonoboFloating"
      title={model?.displayLabel ?? modelId}
      titleIcon={titleIcon ?? undefined}
      onClose={onClose}
      minWidth={480}
      minHeight={360}
      defaultWidth="min(720px, 100vw - 40px)"
      defaultHeight="min(580px, 100vh - 120px)"
      headerExtras={
        provider?.docsUrl ? (
          <Anchor
            href={provider.docsUrl}
            target="_blank"
            rel="noreferrer"
            aria-label={`${provider.displayName} documentation`}
            title={`${provider.displayName} documentation`}
          >
            <IconExternalLink size={14} />
          </Anchor>
        ) : null
      }
    >
      <div className={classes.body}>
        {loading && !model ? (
          <PanelLoading variant="list" rows={4} rowHeight={44} />
        ) : !model ? (
          <div className={classes.empty}>
            {error ?? "Model not found."}
          </div>
        ) : (
          <>
            <div className={classes.header}>
              <div className={classes.headerText}>
                <code className={classes.modelId}>{model.modelId}</code>
                <div className={classes.providerRow}>
                  {provider && (
                    <span className={classes.providerChip}>
                      <ProviderAvatar provider={provider} size={12} />
                      {provider.displayName}
                    </span>
                  )}
                  {model.deprecated && (
                    <span className={classes.deprecatedChip}>
                      <IconAlertTriangle size={10} /> DEPRECATED
                    </span>
                  )}
                  {refreshing && (
                    <span
                      className={classes.refreshingChip}
                      title="Refreshing model detail"
                    >
                      <IconRefresh size={10} className={classes.spin} />
                      refreshing
                    </span>
                  )}
                </div>
              </div>
            </div>
            <Scrollbar
              variant="thin"
              className={classes.scrollBody}
              style={{ flex: 1, minHeight: 0 }}
            >
              {model.description && (
                <section className={classes.section}>
                  <div className={classes.sectionTitle}>Description</div>
                  <p className={classes.description}>{model.description}</p>
                </section>
              )}

              <section className={classes.section}>
                <div className={classes.sectionTitle}>Capabilities</div>
                <div className={classes.capRow}>
                  <ContextBadge value={model.capabilities.contextLength} />
                  {model.capabilities.maxOutputTokens != null && (
                    <Tooltip
                      label={`Max output: ${model.capabilities.maxOutputTokens.toLocaleString()} tokens`}
                    >
                      <span className={classes.metaChip}>
                        <IconGauge size={11} />
                        {Math.round(model.capabilities.maxOutputTokens / 1024)}K out
                      </span>
                    </Tooltip>
                  )}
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
                </div>
              </section>

              <section className={classes.section}>
                <div className={classes.sectionTitle}>Data quality</div>
                <Tooltip label={CAPABILITY_SOURCE_TOOLTIP[model.capabilitySource]}>
                  <span
                    className={
                      model.capabilitySource === "fallback"
                        ? `${classes.qualityChip} ${classes.qualityFallback}`
                        : classes.qualityChip
                    }
                  >
                    <IconCircleCheckFilled size={11} />
                    {CAPABILITY_SOURCE_LABEL[model.capabilitySource]}
                  </span>
                </Tooltip>
              </section>

              {model.deprecated && model.replacedBy && (
                <section className={classes.section}>
                  <div className={classes.sectionTitle}>Replacement</div>
                  <div className={classes.replacementHint}>
                    <span>
                      Replaced by <code>{model.replacedBy}</code>
                    </span>
                    <Button
                      variant="outline"
                      size="xs"
                      loading={replacementBusy}
                      disabled={replacementBusy}
                      onClick={() => void handleUseReplacement(model.replacedBy!)}
                    >
                      Use replacement
                    </Button>
                  </div>
                </section>
              )}

              {detail?.enrichment && (
                <EnrichmentSection enrichment={detail.enrichment} />
              )}
            </Scrollbar>
          </>
        )}
      </div>
    </FloatingWindow>
  );
}

/** DeepInfra-specific extras. Render only when enrichment is present. */
function EnrichmentSection({
  enrichment,
}: {
  enrichment: NonNullable<RemoteModelDetail["enrichment"]>;
}) {
  const {
    version,
    quantization,
    mmlu,
    schemas,
    coverImageUrl,
    featured,
  } = enrichment;
  // Skip the whole section if nothing of substance was returned.
  if (
    !version
    && !quantization
    && mmlu == null
    && schemas.length === 0
    && !coverImageUrl
    && !featured
  ) {
    return null;
  }
  return (
    <section className={classes.section}>
      <div className={classes.sectionTitle}>Provider detail</div>
      {coverImageUrl && (
        <img
          src={coverImageUrl}
          alt=""
          className={classes.coverImage}
          loading="lazy"
        />
      )}
      <div className={classes.statsGrid}>
        {version && (
          <div className={classes.stat}>
            <span className={classes.statLabel}>Version</span>
            <span className={classes.statValue}>{version}</span>
          </div>
        )}
        {quantization && (
          <div className={classes.stat}>
            <span className={classes.statLabel}>Quantization</span>
            <span className={classes.statValue}>{quantization}</span>
          </div>
        )}
        {mmlu != null && (
          <div className={classes.stat}>
            <span className={classes.statLabel}>MMLU</span>
            <span className={classes.statValue}>
              {(mmlu * 100).toFixed(1)}%
            </span>
          </div>
        )}
        {featured && (
          <div className={classes.stat}>
            <span className={classes.statLabel}>Status</span>
            <span className={classes.statValue}>Featured</span>
          </div>
        )}
      </div>
      {schemas.length > 0 && (
        <div className={classes.schemaList}>
          <span className={classes.schemaListLabel}>
            <IconTags size={11} /> Schemas
          </span>
          {schemas.map((s) => (
            <span key={s} className={classes.schemaChip}>
              {s}
            </span>
          ))}
        </div>
      )}
    </section>
  );
}
