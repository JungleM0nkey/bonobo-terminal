import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button } from "@bonobo/ui";
import { IconRefresh } from "@tabler/icons-react";
import {
  capabilitiesFromRemoteModel,
  capabilitiesToTags,
  type PresetTag,
  type RemoteModel,
  type RemoteProvider,
} from "@bonobo/shared-schemas";
import { useRemoteModelsStore } from "../../../stores/remoteModelsStore.js";
import { RemoteCatalogRow } from "./RemoteCatalogRow.js";
import { PanelLoading } from "../../../components/shared/PanelLoading.js";
import { OverflowPillAffordance } from "../../../components/shared/OverflowPillAffordance.js";
import classes from "./RemoteCatalogPanel.module.css";

interface RemoteCatalogPanelProps {
  provider: RemoteProvider;
  /** Global search string. Pushed down from `RemoteTab` so a single input
   *  filters every visible provider's catalog at once. Empty string =
   *  no search filter. */
  search?: string;
  /** Capability tags layered on top of `search`. A model passes only when
   *  every selected tag is among the ones derived from its capabilities +
   *  description. Empty / absent set applies no extra filtering. */
  capabilityFilter?: Set<PresetTag>;
  /** When true, the list drops its bounded `max-height` and grows with
   *  flex to fill the parent. Set by `<ProviderSection>` when its
   *  section is the only visible one (single-provider filter), so the
   *  rows extend to the bottom of the viewport instead of leaving a
   *  gap below the bounded cap. */
  expandToFill?: boolean;
}

/**
 * Catalog body for a single remote provider — list, alerts, and empty
 * state. The provider header (avatar / name / fetched-at / refresh / key /
 * docs actions) and the search input both live in the parent
 * `<ProviderSection>` and `<RemoteTab>` respectively; this component only
 * renders the rows.
 */
export function RemoteCatalogPanel({
  provider,
  search,
  capabilityFilter,
  expandToFill = false,
}: RemoteCatalogPanelProps) {
  const catalog = useRemoteModelsStore(
    (s) => s.catalogs[provider.providerId],
  );
  const refreshing = useRemoteModelsStore(
    (s) => s.refreshingByProvider[provider.providerId],
  );
  const error = useRemoteModelsStore(
    (s) => s.errorByProvider[provider.providerId],
  );
  const loadCatalog = useRemoteModelsStore((s) => s.loadCatalog);
  const enableModel = useRemoteModelsStore((s) => s.enableModel);
  const disableModel = useRemoteModelsStore((s) => s.disableModel);

  const [busyModelId, setBusyModelId] = useState<string | null>(null);
  // Ref for the bounded scroll area that wraps the row list. The
  // <OverflowPillAffordance> mounted inside it scopes its "{N} more" count
  // to THIS provider's overflow — previously a single pill at the bottom of
  // the entire Remote tab counted cards across every provider, which made
  // a 193-row DeepInfra catalog show "193 more" anchored to the wrong place.
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!catalog) {
      void loadCatalog(provider.providerId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provider.providerId]);

  const handleRefresh = (): void => {
    void loadCatalog(provider.providerId, { refresh: true });
  };

  const handleToggle = async (
    modelId: string,
    nextEnabled: boolean,
  ): Promise<void> => {
    setBusyModelId(modelId);
    try {
      if (nextEnabled) {
        await enableModel(provider.providerId, modelId);
      } else {
        await disableModel(provider.providerId, modelId);
      }
    } finally {
      setBusyModelId(null);
    }
  };

  // Unified, sorted, filtered list. Order: enabled-active → enabled-deprecated
  // → available, alphabetic by displayLabel within each group. Search filters
  // both the visible list and the in-place ordering (no group disappears).
  const sortedModels = useMemo<RemoteModel[]>(() => {
    const all = catalog?.models ?? [];
    const q = (search ?? "").trim().toLowerCase();
    const filtered = all.filter((m) => {
      if (q) {
        const hit =
          m.displayLabel.toLowerCase().includes(q) ||
          m.modelId.toLowerCase().includes(q);
        if (!hit) return false;
      }
      if (capabilityFilter && capabilityFilter.size > 0) {
        const present = new Set(
          capabilitiesToTags(
            capabilitiesFromRemoteModel({
              modelId: m.modelId,
              displayLabel: m.displayLabel,
              description: m.description,
              supportsVision: m.capabilities.supportsVision,
              supportsTools: m.capabilities.supportsTools,
              supportsThinking: m.capabilities.supportsThinking,
            }),
          ),
        );
        for (const t of capabilityFilter) {
          if (!present.has(t)) return false;
        }
      }
      return true;
    });
    return [...filtered].sort((a, b) => {
      const aRank = !a.enabled ? 2 : a.deprecated ? 1 : 0;
      const bRank = !b.enabled ? 2 : b.deprecated ? 1 : 0;
      if (aRank !== bRank) return aRank - bRank;
      return a.displayLabel.localeCompare(b.displayLabel);
    });
  }, [catalog?.models, search, capabilityFilter]);

  // Build a fast-lookup map for resolving `replacedBy` references inside
  // the row component without each row re-scanning the full list.
  const byModelId = useMemo(() => {
    const map = new Map<string, RemoteModel>();
    for (const m of catalog?.models ?? []) map.set(m.modelId, m);
    return map;
  }, [catalog?.models]);

  const isEmpty =
    !refreshing &&
    !error &&
    catalog !== undefined &&
    catalog.models.length === 0;

  return (
    <div className={classes.body}>
      {error && (
        <div className={classes.alertWrap}>
          <Alert color="red" variant="light" title="Failed to load catalog">
            {error}
          </Alert>
        </div>
      )}

      {catalog?.warnings && catalog.warnings.length > 0 && (
        <div className={classes.alertWrap}>
          <Alert color="yellow" variant="light" title="Provider warnings">
            <ul className={classes.warningList}>
              {catalog.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </Alert>
        </div>
      )}

      {isEmpty && (
        <EmptyState keySet={provider.keySet} onRefresh={handleRefresh} />
      )}

      {!isEmpty && refreshing && !catalog && (
        <PanelLoading variant="list" rows={5} rowHeight={56} />
      )}

      {catalog && catalog.models.length > 0 && (
        <div
          ref={listRef}
          className={classes.list}
          data-fill={expandToFill || undefined}
        >
          {sortedModels.length === 0 && (
            <div className={classes.listEmpty}>
              No matches for the current filter.
            </div>
          )}
          {sortedModels.map((m) => {
            const replacement = m.deprecated && m.replacedBy
              ? byModelId.get(m.replacedBy) ?? null
              : null;
            return (
              <div
                key={m.modelId}
                data-card-id={m.modelId}
                className={classes.listItem}
              >
                <RemoteCatalogRow
                  model={m}
                  provider={provider}
                  replacement={replacement}
                  onToggle={(id, next) => void handleToggle(id, next)}
                  onUseReplacement={(id) => void handleToggle(id, true)}
                  busy={busyModelId === m.modelId}
                  replacementBusy={
                    replacement ? busyModelId === replacement.modelId : false
                  }
                />
              </div>
            );
          })}
          <OverflowPillAffordance containerRef={listRef} />
        </div>
      )}
    </div>
  );
}

interface EmptyStateProps {
  keySet: boolean;
  onRefresh: () => void;
}

function EmptyState({ keySet, onRefresh }: EmptyStateProps) {
  return (
    <div className={classes.empty}>
      <div className={classes.emptyTitle}>No models in this catalog yet</div>
      <p className={classes.emptyBody}>
        {keySet
          ? "The provider returned no models. Try refreshing — this can also happen during transient upstream outages."
          : "Set an API key above to fetch the live catalog."}
      </p>
      {keySet && (
        <Button
          variant="outline"
          size="xs"
          leftSection={<IconRefresh size={14} />}
          onClick={onRefresh}
        >
          Refresh
        </Button>
      )}
    </div>
  );
}
