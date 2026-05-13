import { useEffect, useMemo, useRef, useState } from "react";
import { OverflowPillAffordance } from "../../components/shared/OverflowPillAffordance";
import { SidebarResizeHandle } from "./components/SidebarResizeHandle.js";

const DEFAULT_SIDEBAR_WIDTH = 220;
import { useUIStore } from "../../stores/uiStore.js";
import {
  ActionIcon,
  Button,
  Loader,
  Stack,
  Text,
  TextInput,
  Tooltip,
  notify,
} from "@bonobo/ui";
import { SavePathStrip } from "./components/SavePathStrip.js";
import { InstallProgressCard } from "./components/InstallProgressCard.js";
import {
  IconAdjustments,
  IconCpu,
  IconDownload,
  IconRefresh,
  IconRulerMeasure,
  IconSearch,
  IconSparkles,
  IconStack2,
} from "@tabler/icons-react";
import { useModelsStore } from "../../stores/modelsStore.js";
import { useLocalPresets } from "../../hooks/models/useLocalPresets.js";
import { useActiveInstallRuns } from "../../hooks/modelPortal/useActiveInstallRuns.js";
import { LocalModelCard } from "../../components/shared/LocalModelCard.js";
import { useDeleteModel } from "../../components/shared/DeleteModelModal.js";
import { PanelLoading } from "../../components/shared/PanelLoading.js";
import {
  groupInstalledByPreset,
  totalBytes,
  type PresetWithFiles,
} from "../../components/shared/localModelGroups.js";
import {
  FacetRow,
  FacetSidebar,
  type FacetSectionDef,
} from "./components/FacetSidebar.js";
import {
  AppliedFiltersBar,
  type AppliedChip,
} from "./components/AppliedFiltersBar.js";
import {
  ARCHITECTURES,
  KNOWN_QUANTS,
  SIZE_LABELS,
  architecturesFromHaystack,
  bucketQuant,
  quantFromFilename,
  sizeBucketForBytes,
  toggleInSet,
  type Architecture,
  type QuantBucket,
  type SizeBucket,
} from "./components/modelFilters.js";
import {
  capabilityChips,
  renderCapabilityRows,
} from "./components/capabilityFilter.js";
import { capsAsTagSet } from "./components/capabilityBadge.js";
import {
  capabilitiesFromPreset,
  type PresetTag,
  type UpdateStatus,
} from "@bonobo/shared-schemas";
import styles from "./InstalledTab.module.css";
import browseClasses from "./BrowseTab.module.css";

/** Build the scan-complete toast from a reconcile result. Returns null when
 *  nothing changed so the caller can show a different "no-op" message. */
function describeScan(last: {
  adopted: number;
  autoRegistered: number;
  prunedPresets: number;
  residual: number;
}): string | null {
  const parts: string[] = [];
  if (last.autoRegistered > 0) parts.push(`registered ${last.autoRegistered}`);
  if (last.adopted > 0) parts.push(`adopted ${last.adopted}`);
  if (last.prunedPresets > 0) parts.push(`pruned ${last.prunedPresets}`);
  if (parts.length === 0) return null;
  return parts.join(", ");
}

// ---------------------------------------------------------------------------
// Filter state + derivation helpers
// ---------------------------------------------------------------------------

interface InstalledFilterState {
  quants: Set<QuantBucket>;
  sizes: Set<SizeBucket>;
  archs: Set<Architecture>;
  caps: Set<PresetTag>;
  hasUpdate: boolean;
}

const emptyFilters = (): InstalledFilterState => ({
  quants: new Set(),
  sizes: new Set(),
  archs: new Set(),
  caps: new Set(),
  hasUpdate: false,
});

function hasActiveFilters(f: InstalledFilterState): boolean {
  return (
    f.quants.size > 0
    || f.sizes.size > 0
    || f.archs.size > 0
    || f.caps.size > 0
    || f.hasUpdate
  );
}

function capsForGroup(group: PresetWithFiles): Set<PresetTag> {
  return capsAsTagSet(capabilitiesFromPreset(group.preset));
}

/** Build a Set<`${repoId}:${filename}`> of files with `hasUpdate=true` so
 *  the per-group predicate can do an O(1) membership check. */
function buildUpdateKeySet(updates: UpdateStatus[]): Set<string> {
  const keys = new Set<string>();
  for (const u of updates) {
    if (u.hasUpdate) keys.add(`${u.repoId}:${u.filename}`);
  }
  return keys;
}

function quantBucketsForGroup(group: PresetWithFiles): Set<QuantBucket> {
  const out = new Set<QuantBucket>();
  for (const f of group.files) {
    // GGUF metadata wins when present (canonical); fall back to filename
    // heuristic. Either way we collapse to one of the six buckets.
    const raw = f.ggufMetadata?.quantization || quantFromFilename(f.filename);
    out.add(bucketQuant(raw));
  }
  return out;
}

function architecturesForGroup(group: PresetWithFiles): Set<Architecture> {
  const archs = new Set<Architecture>();
  for (const f of group.files) {
    // The GGUF metadata `architecture` field maps directly when set.
    const raw = f.ggufMetadata?.architecture?.toLowerCase();
    if (raw === "llama") archs.add("llama");
    else if (raw === "qwen2" || raw === "qwen3") archs.add("qwen2/3");
    else if (raw === "gemma3") archs.add("gemma3");
    else if (raw === "mistral") archs.add("mistral");
  }
  if (archs.size > 0) return archs;
  // Fallback to id/path haystack when GGUF arch is "unknown" or missing.
  const haystack = [
    group.preset.id,
    group.preset.modelPath ?? "",
    ...group.files.map((f) => `${f.repoId} ${f.filename}`),
  ].join(" ");
  return architecturesFromHaystack(haystack);
}

function groupHasUpdate(group: PresetWithFiles, updateKeys: Set<string>): boolean {
  for (const f of group.files) {
    if (updateKeys.has(`${f.repoId}:${f.filename}`)) return true;
  }
  return false;
}

function applyInstalledFilters(
  groups: PresetWithFiles[],
  filters: InstalledFilterState,
  query: string,
  updateKeys: Set<string>,
): PresetWithFiles[] {
  const q = query.trim().toLowerCase();
  const facetsOn = hasActiveFilters(filters);
  if (!facetsOn && !q) return groups;

  return groups.filter((g) => {
    // Search term — match preset label, id, or first file's repoId.
    if (q) {
      const haystack = `${g.preset.label} ${g.preset.id} ${g.files[0]?.repoId ?? ""}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }

    if (filters.quants.size > 0) {
      const buckets = quantBucketsForGroup(g);
      let hit = false;
      for (const b of filters.quants) {
        if (buckets.has(b)) { hit = true; break; }
      }
      if (!hit) return false;
    }

    if (filters.sizes.size > 0) {
      if (!filters.sizes.has(sizeBucketForBytes(totalBytes(g.files)))) return false;
    }

    if (filters.archs.size > 0) {
      const arch = architecturesForGroup(g);
      let hit = false;
      for (const a of filters.archs) {
        if (arch.has(a)) { hit = true; break; }
      }
      if (!hit) return false;
    }

    if (filters.caps.size > 0) {
      const present = capsForGroup(g);
      for (const t of filters.caps) {
        if (!present.has(t)) return false;
      }
    }
    if (filters.hasUpdate && !groupHasUpdate(g, updateKeys)) return false;

    return true;
  });
}

function availableQuantBuckets(groups: PresetWithFiles[]): Set<QuantBucket> {
  const found = new Set<QuantBucket>();
  for (const g of groups) {
    for (const b of quantBucketsForGroup(g)) found.add(b);
  }
  return found;
}

function availableArchitectures(groups: PresetWithFiles[]): Set<Architecture> {
  const found = new Set<Architecture>();
  for (const g of groups) {
    for (const a of architecturesForGroup(g)) found.add(a);
  }
  return found;
}

function availableCapTags(groups: PresetWithFiles[]): Set<PresetTag> {
  const found = new Set<PresetTag>();
  for (const g of groups) {
    for (const t of capsForGroup(g)) found.add(t);
  }
  return found;
}

// ---------------------------------------------------------------------------
// Sidebar + chips
// ---------------------------------------------------------------------------

type SectionKey = "caps" | "quant" | "size" | "arch" | "status";

function installedFacetSections(
  filters: InstalledFilterState,
  setFilters: (updater: (prev: InstalledFilterState) => InstalledFilterState) => void,
  availableQuants: Set<QuantBucket>,
  availableArchs: Set<Architecture>,
  availableCaps: Set<PresetTag>,
  hasUpdateOption: boolean,
): FacetSectionDef<SectionKey>[] {
  const quantOptions = [...KNOWN_QUANTS, "Other" as const].filter(
    (q) => availableQuants.has(q),
  );
  const archOptions = ARCHITECTURES.filter((a) => availableArchs.has(a));

  // Section order intentionally mirrors Browse/Remote: Capabilities first
  // (most actively used predicate), then the structural facets.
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
      key: "quant",
      icon: IconStack2,
      title: "Quantization",
      hidden: quantOptions.length === 0,
      render: () =>
        quantOptions.map((q) => (
          <FacetRow
            key={q}
            label={q}
            checked={filters.quants.has(q)}
            onChange={() =>
              setFilters((prev) => ({ ...prev, quants: toggleInSet(prev.quants, q) }))
            }
          />
        )),
    },
    {
      key: "size",
      icon: IconRulerMeasure,
      title: "Size",
      render: () =>
        (Object.keys(SIZE_LABELS) as SizeBucket[]).map((s) => (
          <FacetRow
            key={s}
            label={SIZE_LABELS[s]}
            checked={filters.sizes.has(s)}
            onChange={() =>
              setFilters((prev) => ({ ...prev, sizes: toggleInSet(prev.sizes, s) }))
            }
          />
        )),
    },
    {
      key: "arch",
      icon: IconCpu,
      title: "Architecture",
      hidden: archOptions.length === 0,
      render: () =>
        archOptions.map((a) => (
          <FacetRow
            key={a}
            label={a}
            checked={filters.archs.has(a)}
            onChange={() =>
              setFilters((prev) => ({ ...prev, archs: toggleInSet(prev.archs, a) }))
            }
          />
        )),
    },
    {
      key: "status",
      icon: IconAdjustments,
      title: "Status",
      hidden: !hasUpdateOption,
      render: () => (
        <FacetRow
          label="Has update available"
          checked={filters.hasUpdate}
          onChange={() =>
            setFilters((prev) => ({ ...prev, hasUpdate: !prev.hasUpdate }))
          }
        />
      ),
    },
  ];
}

function buildInstalledChips(
  filters: InstalledFilterState,
  setFilters: (updater: (prev: InstalledFilterState) => InstalledFilterState) => void,
  query: string,
  clearQuery: () => void,
): AppliedChip[] {
  const chips: AppliedChip[] = [];
  if (query.trim().length > 0) {
    chips.push({ key: "search", label: `Search: ${query}`, icon: IconSearch, onRemove: clearQuery });
  }
  for (const q of filters.quants) {
    chips.push({
      key: `q:${q}`,
      label: q,
      icon: IconStack2,
      onRemove: () =>
        setFilters((prev) => ({ ...prev, quants: toggleInSet(prev.quants, q) })),
    });
  }
  for (const s of filters.sizes) {
    chips.push({
      key: `s:${s}`,
      label: SIZE_LABELS[s],
      icon: IconRulerMeasure,
      onRemove: () =>
        setFilters((prev) => ({ ...prev, sizes: toggleInSet(prev.sizes, s) })),
    });
  }
  for (const a of filters.archs) {
    chips.push({
      key: `a:${a}`,
      label: a,
      icon: IconCpu,
      onRemove: () =>
        setFilters((prev) => ({ ...prev, archs: toggleInSet(prev.archs, a) })),
    });
  }
  for (const chip of capabilityChips(filters.caps, (next) =>
    setFilters((prev) => ({ ...prev, caps: next })),
  )) {
    chips.push(chip);
  }
  if (filters.hasUpdate) {
    chips.push({
      key: "s:update",
      label: "Has update available",
      icon: IconDownload,
      onRemove: () => setFilters((prev) => ({ ...prev, hasUpdate: false })),
    });
  }
  return chips;
}

// ---------------------------------------------------------------------------
// InstalledTab
// ---------------------------------------------------------------------------

export function InstalledTab() {
  const installed = useModelsStore((s) => s.installed);
  const loading = useModelsStore((s) => s.installedLoading);
  const loadInstalled = useModelsStore((s) => s.loadInstalled);
  const scanning = useModelsStore((s) => s.scanning);
  const rescan = useModelsStore((s) => s.rescan);
  const openDetail = useModelsStore((s) => s.openModelDetail);
  const updates = useModelsStore((s) => s.updates);

  const { presets, loading: presetsLoading } = useLocalPresets();
  const { request: requestDelete, modal: deleteModal } = useDeleteModel();
  const { active: activeRuns } = useActiveInstallRuns();

  const [filters, setFilters] = useState<InstalledFilterState>(emptyFilters);
  const [query, setQuery] = useState("");

  // Auto-refresh on mount — the watcher may have mutated installed_models
  // while the tab wasn't focused. No silent scan call; the watcher already
  // reconciled. This is just a read.
  useEffect(() => {
    void loadInstalled();
  }, [loadInstalled]);

  const groups = useMemo(
    () => groupInstalledByPreset(presets, installed).filter((g) => g.files.length > 0),
    [presets, installed],
  );

  const updateKeys = useMemo(() => buildUpdateKeySet(updates), [updates]);
  const availableQuants = useMemo(() => availableQuantBuckets(groups), [groups]);
  const availableArchs = useMemo(() => availableArchitectures(groups), [groups]);
  const availableCaps = useMemo(() => availableCapTags(groups), [groups]);
  const hasUpdateOption = useMemo(
    () => groups.some((g) => groupHasUpdate(g, updateKeys)),
    [groups, updateKeys],
  );

  const filteredGroups = useMemo(
    () => applyInstalledFilters(groups, filters, query, updateKeys),
    [groups, filters, query, updateKeys],
  );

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
        ? buildInstalledChips(filters, setFilters, query, () => setQuery(""))
        : [],
    [filters, filtersActive, query],
  );

  async function handleRescan() {
    await rescan();
    const last = useModelsStore.getState().lastScan;
    if (!last) return;
    const summary = describeScan(last);
    if (summary) {
      notify({ title: "Rescan complete", message: summary, color: "green" });
    } else if (last.residual > 0) {
      notify({
        title: "Rescan complete",
        message: `${last.residual} file${last.residual === 1 ? "" : "s"} couldn't be auto-registered — check server logs.`,
        color: "yellow",
      });
    } else {
      notify({ title: "Rescan complete", message: "Everything up to date.", color: "blue" });
    }
  }

  const isLoading = loading || presetsLoading;
  const hasAnyData = groups.length > 0;
  // Hide the filter sidebar entirely until there's at least one row — saves
  // the empty-state from looking lopsided.
  const showSidebar = hasAnyData;

  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const sidebarRef = useRef<HTMLDivElement>(null);
  const sidebarWidth =
    useUIStore((s) => s.modelsFilterSidebarWidth.installed) ?? DEFAULT_SIDEBAR_WIDTH;
  const setSidebarWidth = useUIStore((s) => s.setModelsFilterSidebarWidth);

  return (
    <div className={styles.tab}>
      <SavePathStrip
        rightSlot={
          <Tooltip label={scanning ? "Rescanning..." : "Rescan models directory"} position="top">
            <ActionIcon
              variant="subtle"
              size="sm"
              aria-label="Rescan models directory"
              onClick={() => void handleRescan()}
              disabled={scanning}
            >
              {scanning ? <Loader size="xs" /> : <IconRefresh size={14} />}
            </ActionIcon>
          </Tooltip>
        }
      />
      <div className={browseClasses.layout}>
        {showSidebar && (
          <div
            className={browseClasses.sidebarColumn}
            style={{ ["--sidebar-width" as string]: `${sidebarWidth}px` }}
          >
            <div className={browseClasses.sidebarSearch}>
              <TextInput
                size="sm"
                variant="seamless"
                leftSection={<IconSearch size={14} />}
                placeholder="Filter installed models…"
                value={query}
                onChange={(e) => setQuery(e.currentTarget.value)}
              />
            </div>
            <div ref={sidebarRef} className={browseClasses.sidebarScroller}>
              <FacetSidebar
                sections={installedFacetSections(
                  filters,
                  setFilters,
                  availableQuants,
                  availableArchs,
                  availableCaps,
                  hasUpdateOption,
                )}
              />
              <OverflowPillAffordance
                containerRef={sidebarRef}
                mode="indicator"
                pills={false}
              />
            </div>
            <SidebarResizeHandle
              width={sidebarWidth}
              onWidthChange={(px) => setSidebarWidth("installed", px)}
              ariaLabel="Installed filters"
            />
          </div>
        )}
        <div ref={scrollAreaRef} className={styles.scrollArea}>
          {activeRuns.length > 0 && (
            <Stack gap="xs">
              {activeRuns.map((r) => (
                <InstallProgressCard key={r.id} runId={r.id} />
              ))}
            </Stack>
          )}
          {filtersActive && (
            <AppliedFiltersBar chips={appliedChips} onClearAll={resetFilters} />
          )}
          {isLoading && !hasAnyData ? (
            <PanelLoading variant="list" rows={6} rowHeight={64} />
          ) : !hasAnyData ? (
            <div className={styles.installedEmpty}>
              <Text c="dimmed">No models installed yet. Head to Browse to install one.</Text>
            </div>
          ) : filteredGroups.length === 0 ? (
            <div className={browseClasses.emptyFiltered}>
              <span>No installed models match the current filters — clear some to see more.</span>
              <Button variant="subtle" size="xs" onClick={resetFilters} disabled={!filtersActive}>
                Clear filters
              </Button>
            </div>
          ) : (
            <Stack gap="xs">
              {filteredGroups.map(({ preset, files }) => (
                <div key={preset.id} data-card-id={preset.id}>
                  <LocalModelCard
                    preset={preset}
                    installedFiles={files}
                    surface="models"
                    onOpenDetail={openDetail}
                    onDelete={(p, f) => requestDelete({ preset: p, files: f })}
                  />
                </div>
              ))}
            </Stack>
          )}
          <OverflowPillAffordance containerRef={scrollAreaRef} />
        </div>
      </div>

      {deleteModal}
    </div>
  );
}
