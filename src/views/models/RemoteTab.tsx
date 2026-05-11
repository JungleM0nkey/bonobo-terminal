import { useEffect, useMemo, useState } from "react";
import {
  ActionIcon,
  Button,
  Modal,
  PasswordInput,
  Scrollbar,
  TextInput,
  Tooltip,
  formatRelativeTime,
} from "@bonobo/ui";
import {
  IconAlertTriangle,
  IconBuildingFactory,
  IconDeviceFloppy,
  IconExternalLink,
  IconKey,
  IconKeyOff,
  IconPencil,
  IconRefresh,
  IconRosetteDiscountCheck,
  IconSearch,
  IconShieldCheck,
  IconSparkles,
  IconX,
} from "@tabler/icons-react";
import {
  capabilitiesFromRemoteModel,
  type PresetTag,
  type ProviderId,
  type RemoteProvider,
} from "@bonobo/shared-schemas";
import { useRemoteModelsStore } from "../../stores/remoteModelsStore.js";
import { RemoteCatalogPanel } from "./components/RemoteCatalogPanel.js";
import { ProviderAvatar } from "./components/ProviderAvatar.js";
import { PanelLoading } from "../../components/shared/PanelLoading.js";
import {
  FacetRow,
  FacetSidebar,
  type FacetSectionDef,
} from "./components/FacetSidebar.js";
import {
  AppliedFiltersBar,
  type AppliedChip,
} from "./components/AppliedFiltersBar.js";
import { toggleInSet } from "./components/modelFilters.js";
import {
  capabilityChips,
  renderCapabilityRows,
} from "./components/capabilityFilter.js";
import { capsAsTagSet } from "./components/capabilityBadge.js";
import classes from "./RemoteTab.module.css";
import browseClasses from "./BrowseTab.module.css";

interface RemoteFilterState {
  providers: Set<ProviderId>;
  caps: Set<PresetTag>;
  keyStatus: Set<"set" | "missing">;
}

const emptyFilters = (): RemoteFilterState => ({
  providers: new Set(),
  caps: new Set(),
  keyStatus: new Set(),
});

function hasActiveFilters(f: RemoteFilterState): boolean {
  return (
    f.providers.size > 0
    || f.caps.size > 0
    || f.keyStatus.size > 0
  );
}

type SectionKey = "providers" | "caps" | "key";

function keyStatusForProvider(p: RemoteProvider): "set" | "missing" {
  return p.keySet ? "set" : "missing";
}

/**
 * Remote-models tab — peer of Browse / Installed / Updates inside the
 * Models page. The new layout mirrors Browse: a filter sidebar on the
 * left selects which providers + capabilities are visible; the results
 * column renders one section per visible provider, each backed by
 * <RemoteCatalogPanel>. Per-provider API-key actions live on the section
 * header so they stay reachable when multiple providers are shown at once.
 */
export function RemoteTab() {
  const providers = useRemoteModelsStore((s) => s.providers);
  const providersLoading = useRemoteModelsStore((s) => s.providersLoading);
  const loadProviders = useRemoteModelsStore((s) => s.loadProviders);

  const [filters, setFilters] = useState<RemoteFilterState>(emptyFilters);
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (providers.length === 0 && !providersLoading) {
      void loadProviders();
    }
  }, [providers.length, providersLoading, loadProviders]);

  const visibleProviders = useMemo<RemoteProvider[]>(() => {
    return providers.filter((p) => {
      if (filters.providers.size > 0 && !filters.providers.has(p.providerId)) return false;
      if (filters.keyStatus.size > 0 && !filters.keyStatus.has(keyStatusForProvider(p))) return false;
      return true;
    });
  }, [providers, filters.providers, filters.keyStatus]);

  // Union of capability tags present across all loaded catalogs. We can
  // only count caps for providers whose catalog has been fetched; until
  // then the Capabilities section may render fewer rows than it will after
  // browsing the providers. Auto-loading every catalog up-front would
  // burn API quota — accept the incremental discovery instead.
  const catalogs = useRemoteModelsStore((s) => s.catalogs);
  const availableCaps = useMemo<Set<PresetTag>>(() => {
    const found = new Set<PresetTag>();
    for (const pid of Object.keys(catalogs)) {
      const c = catalogs[pid as ProviderId];
      if (!c) continue;
      for (const m of c.models) {
        const caps = capabilitiesFromRemoteModel({
          modelId: m.modelId,
          displayLabel: m.displayLabel,
          description: m.description,
          supportsVision: m.capabilities.supportsVision,
          supportsTools: m.capabilities.supportsTools,
          supportsThinking: m.capabilities.supportsThinking,
        });
        for (const t of capsAsTagSet(caps)) found.add(t);
      }
    }
    return found;
  }, [catalogs]);

  const facetsActive = hasActiveFilters(filters);
  const queryActive = query.trim().length > 0;
  const filtersActive = facetsActive || queryActive;
  const resetFilters = () => {
    setFilters(emptyFilters());
    setQuery("");
  };
  const appliedChips = useMemo(
    () =>
      filtersActive
        ? buildRemoteChips(filters, setFilters, providers, query, () => setQuery(""))
        : [],
    [filtersActive, filters, providers, query],
  );

  if (providersLoading && providers.length === 0) {
    return <PanelLoading variant="list" rows={4} rowHeight={56} />;
  }
  if (providers.length === 0) {
    return (
      <div className={classes.bootEmpty}>
        Couldn’t reach the remote-models service. Check the server logs.
      </div>
    );
  }

  return (
    <div className={classes.root}>
      <div className={browseClasses.controlBar}>
        <span />
        <TextInput
          size="sm"
          leftSection={<IconSearch size={14} />}
          placeholder="Filter by name or id…"
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
          aria-label="Filter catalogs"
          style={{ width: 320 }}
        />
      </div>
      <div className={browseClasses.layout}>
        <Scrollbar variant="thin" className={browseClasses.sidebarScroller}>
          <FacetSidebar
            sections={remoteFacetSections(filters, setFilters, providers, availableCaps)}
          />
        </Scrollbar>
        <Scrollbar variant="thin" overflowX="hidden" className={classes.results}>
          {filtersActive && (
            <AppliedFiltersBar chips={appliedChips} onClearAll={resetFilters} />
          )}
          {visibleProviders.length === 0 ? (
            <div className={browseClasses.emptyFiltered}>
              <span>No providers match the current filters — clear some to see more.</span>
              <Button variant="subtle" size="xs" onClick={resetFilters}>
                Clear filters
              </Button>
            </div>
          ) : (
            visibleProviders.map((p) => (
              <ProviderSection
                key={p.providerId}
                provider={p}
                search={query}
                capabilityFilter={filters.caps}
              />
            ))
          )}
        </Scrollbar>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sidebar + chips
// ---------------------------------------------------------------------------

function remoteFacetSections(
  filters: RemoteFilterState,
  setFilters: (updater: (prev: RemoteFilterState) => RemoteFilterState) => void,
  providers: RemoteProvider[],
  availableCaps: Set<PresetTag>,
): FacetSectionDef<SectionKey>[] {
  return [
    {
      key: "providers",
      icon: IconBuildingFactory,
      title: "Provider",
      hidden: providers.length === 0,
      render: () =>
        providers.map((p) => (
          <FacetRow
            key={p.providerId}
            label={p.displayName}
            checked={filters.providers.has(p.providerId)}
            onChange={() =>
              setFilters((prev) => ({
                ...prev,
                providers: toggleInSet(prev.providers, p.providerId),
              }))
            }
          />
        )),
    },
    {
      key: "caps",
      icon: IconSparkles,
      title: "Capabilities",
      hidden: availableCaps.size === 0,
      render: () =>
        renderCapabilityRows({
          selected: filters.caps,
          available: availableCaps,
          setSelected: (next) => setFilters((prev) => ({ ...prev, caps: next })),
        }),
    },
    {
      key: "key",
      icon: IconKey,
      title: "Key status",
      render: () => (
        <>
          <FacetRow
            label="Has API key set"
            checked={filters.keyStatus.has("set")}
            onChange={() =>
              setFilters((prev) => ({
                ...prev,
                keyStatus: toggleInSet(prev.keyStatus, "set"),
              }))
            }
          />
          <FacetRow
            label="Missing key"
            checked={filters.keyStatus.has("missing")}
            onChange={() =>
              setFilters((prev) => ({
                ...prev,
                keyStatus: toggleInSet(prev.keyStatus, "missing"),
              }))
            }
          />
        </>
      ),
    },
  ];
}

function buildRemoteChips(
  filters: RemoteFilterState,
  setFilters: (updater: (prev: RemoteFilterState) => RemoteFilterState) => void,
  providers: RemoteProvider[],
  query: string,
  clearQuery: () => void,
): AppliedChip[] {
  const byId = new Map(providers.map((p) => [p.providerId, p.displayName]));
  const chips: AppliedChip[] = [];
  if (query.trim().length > 0) {
    chips.push({ key: "search", label: `Search: ${query}`, icon: IconSearch, onRemove: clearQuery });
  }
  for (const pid of filters.providers) {
    chips.push({
      key: `p:${pid}`,
      label: byId.get(pid) ?? pid,
      icon: IconBuildingFactory,
      onRemove: () =>
        setFilters((prev) => ({
          ...prev,
          providers: toggleInSet(prev.providers, pid),
        })),
    });
  }
  for (const chip of capabilityChips(filters.caps, (next) =>
    setFilters((prev) => ({ ...prev, caps: next })),
  )) {
    chips.push(chip);
  }
  for (const k of filters.keyStatus) {
    chips.push({
      key: `k:${k}`,
      label: k === "set" ? "Has API key" : "Missing key",
      icon: k === "set" ? IconKey : IconKeyOff,
      onRemove: () =>
        setFilters((prev) => ({
          ...prev,
          keyStatus: toggleInSet(prev.keyStatus, k),
        })),
    });
  }
  return chips;
}

// ---------------------------------------------------------------------------
// Provider section (header + catalog + key modal)
// ---------------------------------------------------------------------------

interface ProviderSectionProps {
  provider: RemoteProvider;
  search: string;
  capabilityFilter: Set<PresetTag>;
}

function ProviderSection({ provider, search, capabilityFilter }: ProviderSectionProps) {
  const setApiKey = useRemoteModelsStore((s) => s.setApiKey);
  const loadCatalog = useRemoteModelsStore((s) => s.loadCatalog);
  const refreshing = useRemoteModelsStore(
    (s) => s.refreshingByProvider[provider.providerId] === true,
  );
  const catalog = useRemoteModelsStore(
    (s) => s.catalogs[provider.providerId],
  );
  const fetchedAtLabel = catalog
    ? `Updated ${formatRelativeTime(catalog.fetchedAt)}`
    : "Never fetched";
  const handleRefresh = (): void => {
    void loadCatalog(provider.providerId, { refresh: true });
  };
  const [keyInput, setKeyInput] = useState("");
  const [keyModalOpen, setKeyModalOpen] = useState(false);
  const [keyBusy, setKeyBusy] = useState(false);
  // When `keySet` is true we show a masked summary above the input until the
  // user clicks Edit — avoids surprising a saved-key user with an empty field.
  const [editing, setEditing] = useState(false);
  // `validated` gates the Save button. Validation is a client-side shape
  // check (trimmed length ≥ 16, no internal whitespace) since the providers
  // we support don't expose a cheap "ping with this key" endpoint.
  const [validated, setValidated] = useState(false);
  const [validateError, setValidateError] = useState<string | null>(null);

  const openKeyModal = (): void => {
    setKeyInput("");
    setEditing(!provider.keySet);
    setValidated(false);
    setValidateError(null);
    setKeyModalOpen(true);
  };

  const closeKeyModal = (): void => {
    if (keyBusy) return;
    setKeyModalOpen(false);
    setKeyInput("");
    setEditing(false);
    setValidated(false);
    setValidateError(null);
  };

  const startEditing = (): void => {
    setEditing(true);
    setKeyInput("");
    setValidated(false);
    setValidateError(null);
  };

  const handleValidate = (): void => {
    const trimmed = keyInput.trim();
    if (trimmed.length < 16) {
      setValidated(false);
      setValidateError("API keys are usually at least 16 characters.");
      return;
    }
    if (/\s/.test(trimmed)) {
      setValidated(false);
      setValidateError("Key contains whitespace — check for stray newlines.");
      return;
    }
    setValidateError(null);
    setValidated(true);
  };

  const handleSaveKey = async (): Promise<void> => {
    const trimmed = keyInput.trim();
    if (!trimmed || !validated) return;
    setKeyBusy(true);
    try {
      await setApiKey(provider.providerId, trimmed);
      setKeyInput("");
      setEditing(false);
      setValidated(false);
      setKeyModalOpen(false);
    } finally {
      setKeyBusy(false);
    }
  };

  const keyTooltip = provider.keySet
    ? `Replace API key (${provider.apiKeyEnv})`
    : `Set API key (${provider.apiKeyEnv})`;

  return (
    <section className={classes.section}>
      <header className={classes.sectionHeader}>
        <ProviderAvatar provider={provider} size={32} />
        <div className={classes.sectionIdentity}>
          <h2 className={classes.sectionTitle}>{provider.displayName}</h2>
          <span className={classes.sectionSubtitle} title={fetchedAtLabel}>
            {fetchedAtLabel}
          </span>
        </div>
        <div className={classes.sectionActions}>
          <Tooltip label={keyTooltip}>
            <ActionIcon
              variant="subtle"
              size="sm"
              color={provider.keySet ? "green" : "yellow"}
              onClick={openKeyModal}
              aria-label={keyTooltip}
            >
              {provider.keySet ? <IconKey size={14} /> : <IconKeyOff size={14} />}
            </ActionIcon>
          </Tooltip>
          <Tooltip
            label={refreshing ? "Refreshing…" : `Refresh ${provider.displayName} catalog`}
          >
            <ActionIcon
              variant="subtle"
              size="sm"
              onClick={handleRefresh}
              loading={refreshing}
              disabled={refreshing}
              aria-label={`Refresh ${provider.displayName} catalog`}
            >
              <IconRefresh size={14} />
            </ActionIcon>
          </Tooltip>
          {provider.docsUrl && (
            <Tooltip label={`Open ${provider.displayName} docs`}>
              <ActionIcon
                variant="subtle"
                size="sm"
                component="a"
                href={provider.docsUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`Open ${provider.displayName} docs`}
              >
                <IconExternalLink size={14} />
              </ActionIcon>
            </Tooltip>
          )}
        </div>
      </header>

      <Modal
        opened={keyModalOpen}
        onClose={closeKeyModal}
        size="md"
        title={
          <span className={classes.modalTitle}>
            <IconKey size={14} />
            Provider API Key
            <span className={classes.modalProvider}>· {provider.displayName}</span>
          </span>
        }
      >
        <div className={classes.modalBody}>
          {provider.keySet && (
            <div className={classes.currentKeyRow}>
              <span className={classes.currentKeyLabel}>Current</span>
              <code className={classes.currentKeyMask}>••••••••••••••••</code>
              <Tooltip label={editing ? "Cancel edit" : "Replace key"}>
                <ActionIcon
                  variant="subtle"
                  size="sm"
                  color="gray"
                  onClick={() => {
                    if (editing) {
                      setEditing(false);
                      setKeyInput("");
                      setValidated(false);
                      setValidateError(null);
                    } else {
                      startEditing();
                    }
                  }}
                  disabled={keyBusy}
                  aria-label={editing ? "Cancel edit" : "Replace key"}
                >
                  {editing ? <IconX size={14} /> : <IconPencil size={14} />}
                </ActionIcon>
              </Tooltip>
            </div>
          )}
          {(editing || !provider.keySet) && (
            <>
              <div className={classes.keyEditRow}>
                <PasswordInput
                  size="sm"
                  visibilityToggle={false}
                  placeholder="API key"
                  value={keyInput}
                  onChange={(e) => {
                    setKeyInput(e.currentTarget.value);
                    if (validated) setValidated(false);
                    if (validateError) setValidateError(null);
                  }}
                  disabled={keyBusy}
                  autoFocus
                />
                <Tooltip label={validated ? "Key looks valid" : "Validate key"}>
                  <ActionIcon
                    variant={validated ? "filled" : "subtle"}
                    size="lg"
                    color={validated ? "green" : "gray"}
                    onClick={handleValidate}
                    disabled={keyBusy || keyInput.trim().length === 0}
                    aria-label={validated ? "Key looks valid" : "Validate key"}
                  >
                    {validated ? (
                      <IconRosetteDiscountCheck size={18} />
                    ) : (
                      <IconShieldCheck size={18} />
                    )}
                  </ActionIcon>
                </Tooltip>
              </div>
              {validateError && (
                <div className={classes.keyValidationError}>
                  <IconAlertTriangle size={12} />
                  <span>{validateError}</span>
                </div>
              )}
            </>
          )}
        </div>
        <Modal.Footer>
          <Button
            size="sm"
            variant="subtle"
            leftSection={<IconX size={14} />}
            onClick={closeKeyModal}
            disabled={keyBusy}
          >
            Cancel
          </Button>
          <Button
            size="sm"
            variant="filled"
            leftSection={<IconDeviceFloppy size={14} />}
            onClick={() => void handleSaveKey()}
            loading={keyBusy}
            disabled={keyBusy || !validated || !(editing || !provider.keySet)}
          >
            Save
          </Button>
        </Modal.Footer>
      </Modal>

      <RemoteCatalogPanel
        provider={provider}
        search={search}
        capabilityFilter={capabilityFilter}
      />
    </section>
  );
}
