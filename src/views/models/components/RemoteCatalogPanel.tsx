import { useEffect, useMemo, useState } from "react";
import {
  Alert,
  Button,
  Scrollbar,
  TextInput,
  formatRelativeTime,
} from "@bonobo/ui";
import { IconRefresh, IconSearch } from "@tabler/icons-react";
import type { RemoteModel, RemoteProvider } from "@bonobo/shared-schemas";
import { useRemoteModelsStore } from "../../../stores/remoteModelsStore.js";
import { RemoteCatalogRow } from "./RemoteCatalogRow.js";
import { PanelLoading } from "../../../components/shared/PanelLoading.js";
import classes from "./RemoteCatalogPanel.module.css";

interface RemoteCatalogPanelProps {
  provider: RemoteProvider;
}

/**
 * Container-agnostic catalog browser for a single remote provider. Shows a
 * unified flat list of every model the provider exposes, with enabled
 * models hoisted to the top. Per-row deprecation handling lives inside
 * `<RemoteCatalogRow>` (chip + inline "Use replacement" button).
 *
 * Keying the parent on `provider.providerId` is recommended so the search
 * box and per-provider state reset cleanly when the user switches.
 */
export function RemoteCatalogPanel({ provider }: RemoteCatalogPanelProps) {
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

  const [search, setSearch] = useState("");
  const [busyModelId, setBusyModelId] = useState<string | null>(null);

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
    const q = search.trim().toLowerCase();
    const filtered = q
      ? all.filter(
          (m) =>
            m.displayLabel.toLowerCase().includes(q) ||
            m.modelId.toLowerCase().includes(q),
        )
      : all;
    return [...filtered].sort((a, b) => {
      const aRank = !a.enabled ? 2 : a.deprecated ? 1 : 0;
      const bRank = !b.enabled ? 2 : b.deprecated ? 1 : 0;
      if (aRank !== bRank) return aRank - bRank;
      return a.displayLabel.localeCompare(b.displayLabel);
    });
  }, [catalog?.models, search]);

  // Build a fast-lookup map for resolving `replacedBy` references inside
  // the row component without each row re-scanning the full list.
  const byModelId = useMemo(() => {
    const map = new Map<string, RemoteModel>();
    for (const m of catalog?.models ?? []) map.set(m.modelId, m);
    return map;
  }, [catalog?.models]);

  const fetchedLabel = catalog
    ? `Updated ${formatRelativeTime(catalog.fetchedAt)}`
    : "Never fetched";

  const isEmpty =
    !refreshing &&
    !error &&
    catalog !== undefined &&
    catalog.models.length === 0;

  return (
    <div className={classes.body}>
      <div className={classes.header}>
        <TextInput
          variant="terminal"
          size="sm"
          value={search}
          onChange={(e) => setSearch(e.currentTarget.value)}
          placeholder="Filter by name or id…"
          leftSection={<IconSearch size={14} />}
          aria-label="Filter catalog"
          className={classes.search}
        />
        <span className={classes.fetchedAt} title={fetchedLabel}>
          {fetchedLabel}
        </span>
        <Button
          variant="subtle"
          size="xs"
          leftSection={<IconRefresh size={14} />}
          onClick={handleRefresh}
          loading={refreshing === true}
          disabled={refreshing === true}
        >
          Refresh
        </Button>
      </div>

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

      <Scrollbar
        variant="hidden"
        className={classes.scrollBody}
        style={{ flex: 1, minHeight: 0 }}
      >
        {isEmpty && (
          <EmptyState keySet={provider.keySet} onRefresh={handleRefresh} />
        )}

        {!isEmpty && refreshing && !catalog && (
          <PanelLoading variant="list" rows={5} rowHeight={56} />
        )}

        {catalog && catalog.models.length > 0 && (
          <div className={classes.list}>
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
                <RemoteCatalogRow
                  key={m.modelId}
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
              );
            })}
          </div>
        )}
      </Scrollbar>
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
