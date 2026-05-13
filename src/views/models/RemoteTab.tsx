import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActionIcon,
  Button,
  Modal,
  PasswordInput,
  TextInput,
  Tooltip,
  formatRelativeTime,
} from "@bonobo/ui";
import { OverflowPillAffordance } from "../../components/shared/OverflowPillAffordance";
import { SidebarResizeHandle } from "./components/SidebarResizeHandle.js";

const DEFAULT_SIDEBAR_WIDTH = 220;
import {
  IconAlertTriangle,
  IconBuildingFactory,
  IconChevronDown,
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
import { useUIStore } from "../../stores/uiStore.js";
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
  // Per-provider collapse — persisted in localStorage so a user who closes
  // DeepInfra (193 rows) on Monday doesn't have to redo it Tuesday. Each
  // <ProviderSection> reports back through `setCollapsed`.
  const [collapsedMap, setCollapsedMap] = useState<Record<string, boolean>>(
    () => loadCollapsedMap(),
  );
  useEffect(() => {
    persistCollapsedMap(collapsedMap);
  }, [collapsedMap]);
  const toggleCollapsed = useCallback((providerId: string) => {
    setCollapsedMap((prev) => ({ ...prev, [providerId]: !prev[providerId] }));
  }, []);
  const resultsRef = useRef<HTMLDivElement>(null);
  const sidebarRef = useRef<HTMLDivElement>(null);
  const sidebarWidth =
    useUIStore((s) => s.modelsFilterSidebarWidth.remote) ?? DEFAULT_SIDEBAR_WIDTH;
  const setSidebarWidth = useUIStore((s) => s.setModelsFilterSidebarWidth);

  // One-shot cross-panel focus signal. When the Settings drawer fires
  // `openModelsRemoteForProvider`, we filter to just that provider and
  // scroll its section into view. The effect clears the signal so a later
  // tab re-mount won't keep re-applying it.
  const focusProvider = useUIStore((s) => s.modelsRemoteFocusProvider);
  const clearFocus = useUIStore((s) => s.clearModelsRemoteFocus);
  useEffect(() => {
    if (!focusProvider) return;
    // Constrain the provider filter to the requested provider; preserve
    // capability/key filters so the user's prior context doesn't surprise
    // them when they navigate back.
    setFilters((prev) => ({
      ...prev,
      providers: new Set([focusProvider as ProviderId]),
    }));
    setQuery("");
    // Force-expand the focused provider so configure-from-elsewhere never
    // lands the user on a collapsed section.
    setCollapsedMap((prev) =>
      prev[focusProvider] ? { ...prev, [focusProvider]: false } : prev,
    );
    // Defer scroll until the next paint so the filtered list is committed
    // to the DOM. requestAnimationFrame is enough; the filter happens
    // synchronously inside setFilters → React commit.
    const raf = requestAnimationFrame(() => {
      const el = resultsRef.current?.querySelector(
        `[data-provider-id="${focusProvider}"]`,
      );
      el?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    clearFocus();
    return () => cancelAnimationFrame(raf);
  }, [focusProvider, clearFocus]);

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
      <div className={browseClasses.layout}>
        <div
          className={browseClasses.sidebarColumn}
          style={{ ["--sidebar-width" as string]: `${sidebarWidth}px` }}
        >
          <div className={browseClasses.sidebarSearch}>
            <TextInput
              size="sm"
              variant="seamless"
              leftSection={<IconSearch size={14} />}
              placeholder="Filter by name or id…"
              value={query}
              onChange={(e) => setQuery(e.currentTarget.value)}
              aria-label="Filter catalogs"
            />
          </div>
          <div ref={sidebarRef} className={browseClasses.sidebarScroller}>
            <FacetSidebar
              sections={remoteFacetSections(filters, setFilters, providers, availableCaps)}
            />
            <OverflowPillAffordance
              containerRef={sidebarRef}
              mode="indicator"
              pills={false}
            />
          </div>
          <SidebarResizeHandle
            width={sidebarWidth}
            onWidthChange={(px) => setSidebarWidth("remote", px)}
            ariaLabel="Remote filters"
          />
        </div>
        <div ref={resultsRef} className={classes.results}>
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
            visibleProviders.map((p, i) => (
              <ProviderSection
                key={p.providerId}
                provider={p}
                search={query}
                capabilityFilter={filters.caps}
                collapsed={collapsedMap[p.providerId] === true}
                onToggleCollapsed={() => toggleCollapsed(p.providerId)}
                isSole={visibleProviders.length === 1}
                loadIndex={i}
              />
            ))
          )}
          {/* Soft-fade provider sections that fall past the viewport edge so
              the last visible section reads as truncated rather than hard-cut.
              `pills={false}` because sections aren't card-equivalent — a
              "{N} more" count would be misleading. Inner per-provider lists
              still mount their own affordance (with the pill) inside
              <RemoteCatalogPanel>. */}
          <OverflowPillAffordance
            containerRef={resultsRef}
            mode="indicator"
            pills={false}
          />
        </div>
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
  // Section order intentionally mirrors Browse/Installed: Capabilities first
  // (most actively used predicate), then provider/key facets.
  return [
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
      key: "providers",
      icon: IconBuildingFactory,
      title: "Provider",
      hidden: providers.length === 0,
      render: () =>
        providers.map((p) => (
          <FacetRow
            key={p.providerId}
            label={p.displayName}
            leftIcon={<ProviderAvatar provider={p} size={14} />}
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
  collapsed: boolean;
  onToggleCollapsed: () => void;
  /** True when this is the only provider visible after filtering. The
   *  section then expands to fill the `.results` column instead of using
   *  the bounded `min(60vh, 540px)` list height, so a sole-provider view
   *  doesn't leave a gap below the last row. */
  isSole: boolean;
  /** Position in the visible providers list — drives the stagger
   *  animation-delay on first mount so sections fade in top→bottom. */
  loadIndex: number;
}

function ProviderSection({
  provider,
  search,
  capabilityFilter,
  collapsed,
  onToggleCollapsed,
  isSole,
  loadIndex,
}: ProviderSectionProps) {
  const setApiKey = useRemoteModelsStore((s) => s.setApiKey);
  const loadCatalog = useRemoteModelsStore((s) => s.loadCatalog);
  const refreshing = useRemoteModelsStore(
    (s) => s.refreshingByProvider[provider.providerId] === true,
  );
  const catalog = useRemoteModelsStore(
    (s) => s.catalogs[provider.providerId],
  );
  const modelCount = catalog?.models.length ?? 0;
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

  const collapseLabel = collapsed
    ? `Expand ${provider.displayName}`
    : `Collapse ${provider.displayName}`;

  return (
    <section
      className={classes.section}
      data-provider-id={provider.providerId}
      data-collapsed={collapsed || undefined}
      data-sole={isSole && !collapsed ? "true" : undefined}
      style={{ ["--load-index" as string]: String(loadIndex) }}
    >
      <header className={classes.sectionHeader}>
        <ProviderAvatar provider={provider} size={32} />
        <div className={classes.sectionIdentity}>
          <h2 className={classes.sectionTitle}>
            <span className={classes.sectionTitleText}>{provider.displayName}</span>
            {provider.docsUrl && (
              <Tooltip label={`Open ${provider.displayName} docs`}>
                <a
                  className={classes.titleDocsLink}
                  href={provider.docsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`Open ${provider.displayName} docs`}
                >
                  <IconExternalLink size={12} />
                </a>
              </Tooltip>
            )}
          </h2>
          <span className={classes.sectionSubtitle}>
            <span title={fetchedAtLabel}>{fetchedAtLabel}</span>
            {modelCount > 0 && (
              <>
                <span aria-hidden="true" className={classes.subtitleDot}>·</span>
                <span className={classes.subtitleCount}>{modelCount} models</span>
              </>
            )}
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
          <Tooltip label={collapseLabel}>
            <ActionIcon
              variant="subtle"
              size="sm"
              onClick={onToggleCollapsed}
              aria-label={collapseLabel}
              aria-expanded={!collapsed}
              aria-controls={`provider-body-${provider.providerId}`}
            >
              <IconChevronDown
                size={14}
                className={classes.sectionChevron}
                data-open={!collapsed || undefined}
              />
            </ActionIcon>
          </Tooltip>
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

      {/* Body wrapper is ALWAYS mounted so the grid-rows transition has
          something to animate to/from. CSS toggles `grid-template-rows`
          between `1fr` (expanded) and `0fr` (collapsed) — the inner
          `.sectionBodyInner` clips overflow during the lerp so the
          catalog list reveals/conceals smoothly without measuring. */}
      <div
        id={`provider-body-${provider.providerId}`}
        className={classes.sectionBody}
        aria-hidden={collapsed || undefined}
      >
        <div className={classes.sectionBodyInner}>
          <RemoteCatalogPanel
            provider={provider}
            search={search}
            capabilityFilter={capabilityFilter}
            expandToFill={isSole}
          />
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Per-provider collapse persistence — localStorage so the user's "I never
// want to see DeepInfra's 193-row catalog by default" preference survives
// reloads and tab switches.
// ---------------------------------------------------------------------------

const COLLAPSED_STORAGE_KEY = "bonobo.remote-tab.collapsed.v1";

function loadCollapsedMap(): Record<string, boolean> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(COLLAPSED_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "boolean") out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

function persistCollapsedMap(map: Record<string, boolean>): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(COLLAPSED_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Best-effort — quota errors are non-fatal.
  }
}
