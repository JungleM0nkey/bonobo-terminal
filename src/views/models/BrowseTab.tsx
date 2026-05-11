import { useMemo, useState } from "react";
import {
  Button, Scrollbar, Stack, Text, TextInput,
} from "@bonobo/ui";
import {
  IconAdjustments,
  IconCpu,
  IconListCheck,
  IconRulerMeasure,
  IconSearch,
  IconSparkles,
  IconStack2,
} from "@tabler/icons-react";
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
import { useModelsStore } from "../../stores/modelsStore.js";
import { useVram } from "../../hooks/models/useVram.js";
import { ModelResultCard } from "./components/ModelResultCard.js";
import { SavePathStrip } from "./components/SavePathStrip.js";
import { SortChips, type SortValue } from "./components/SortChips.js";
import { useModelSearch } from "./hooks/useModelSearch.js";
import { PanelLoading } from "../../components/shared/PanelLoading.js";
import {
  capabilitiesFromHFResult,
  type HFSearchResult,
  type PresetTag,
} from "@bonobo/shared-schemas";
import classes from "./BrowseTab.module.css";

// ---------------------------------------------------------------------------
// Facet extraction helpers (derived client-side from searchResults)
// ---------------------------------------------------------------------------

// HF pipeline-task tags surfaced on GGUF repos. Mirrors the task filter on
// huggingface.co/models. Only tasks that actually appear in the current
// search results are rendered (see `availableTasks`).
const KNOWN_TASKS: { id: string; label: string }[] = [
  { id: "text-generation", label: "Text Generation" },
  { id: "image-text-to-text", label: "Image-Text to Text" },
  { id: "text2text-generation", label: "Text-to-Text" },
  { id: "any-to-any", label: "Any-to-Any" },
  { id: "automatic-speech-recognition", label: "Speech Recognition" },
  { id: "text-to-speech", label: "Text-to-Speech" },
  { id: "text-to-audio", label: "Text-to-Audio" },
  { id: "audio-text-to-text", label: "Audio-Text to Text" },
  { id: "text-to-image", label: "Text-to-Image" },
  { id: "image-to-text", label: "Image-to-Text" },
  { id: "feature-extraction", label: "Feature Extraction" },
  { id: "sentence-similarity", label: "Sentence Similarity" },
  { id: "fill-mask", label: "Fill-Mask" },
  { id: "text-classification", label: "Text Classification" },
  { id: "token-classification", label: "Token Classification" },
  { id: "question-answering", label: "Question Answering" },
  { id: "summarization", label: "Summarization" },
  { id: "translation", label: "Translation" },
];
const KNOWN_TASK_IDS = new Set(KNOWN_TASKS.map((t) => t.id));

interface FilterState {
  quants: Set<QuantBucket>;
  sizes: Set<SizeBucket>;
  archs: Set<Architecture>;
  tasks: Set<string>;
  caps: Set<PresetTag>;
  hideGated: boolean;
}

const emptyFilters = (): FilterState => ({
  quants: new Set(),
  sizes: new Set(),
  archs: new Set(),
  tasks: new Set(),
  caps: new Set(),
  hideGated: false,
});

function hasActiveFilters(f: FilterState): boolean {
  return (
    f.quants.size > 0
    || f.sizes.size > 0
    || f.archs.size > 0
    || f.tasks.size > 0
    || f.caps.size > 0
    || f.hideGated
  );
}

function tasksFor(result: HFSearchResult): Set<string> {
  const out = new Set<string>();
  for (const tag of result.tags) {
    if (KNOWN_TASK_IDS.has(tag)) out.add(tag);
  }
  return out;
}

/** Architecture derivation. Only tags + repo id are available on search
 *  results; GGUF-level `architecture` is only exposed post-inspect. */
function architecturesFor(result: HFSearchResult): Set<Architecture> {
  return architecturesFromHaystack(`${result.id} ${result.tags.join(" ")}`);
}

// ---------------------------------------------------------------------------
// Pure filter application
// ---------------------------------------------------------------------------

function applyFilters(
  results: HFSearchResult[],
  filters: FilterState,
): HFSearchResult[] {
  if (!hasActiveFilters(filters)) return results;

  return results.filter((r) => {
    // OTHER — Hide gated
    if (filters.hideGated && r.gated !== false) return false;

    // QUANTIZATION — repo passes if any file matches a selected bucket
    if (filters.quants.size > 0) {
      const repoBuckets = new Set<QuantBucket>();
      for (const s of r.siblings) {
        repoBuckets.add(bucketQuant(quantFromFilename(s.rfilename)));
      }
      let hit = false;
      for (const q of filters.quants) {
        if (repoBuckets.has(q)) { hit = true; break; }
      }
      if (!hit) return false;
    }

    // SIZE — any file within selected bucket (skip files with unknown size)
    if (filters.sizes.size > 0) {
      let hit = false;
      for (const s of r.siblings) {
        if (typeof s.size !== "number") continue;
        if (filters.sizes.has(sizeBucketForBytes(s.size))) {
          hit = true;
          break;
        }
      }
      if (!hit) return false;
    }

    // ARCHITECTURE
    if (filters.archs.size > 0) {
      const repoArchs = architecturesFor(r);
      let hit = false;
      for (const a of filters.archs) {
        if (repoArchs.has(a)) { hit = true; break; }
      }
      if (!hit) return false;
    }

    // TASK (pipeline tag) — repo passes if any of its task tags is selected
    if (filters.tasks.size > 0) {
      const repoTasks = tasksFor(r);
      let hit = false;
      for (const t of filters.tasks) {
        if (repoTasks.has(t)) { hit = true; break; }
      }
      if (!hit) return false;
    }

    // CAPABILITIES — AND semantics (all selected caps must be present).
    if (filters.caps.size > 0) {
      const present = capsAsTagSet(capabilitiesFromHFResult(r));
      for (const t of filters.caps) {
        if (!present.has(t)) return false;
      }
    }

    return true;
  });
}

/** Compute which quant buckets actually appear in `results` — we only want
 *  to surface checkboxes for options that would match something. */
function availableQuantBuckets(results: HFSearchResult[]): Set<QuantBucket> {
  const found = new Set<QuantBucket>();
  for (const r of results) {
    for (const s of r.siblings) {
      found.add(bucketQuant(quantFromFilename(s.rfilename)));
    }
  }
  return found;
}

/** Tasks that actually appear in `results` — keeps the facet from listing
 *  20+ checkboxes that all match zero rows. */
function availableTaskIds(results: HFSearchResult[]): Set<string> {
  const found = new Set<string>();
  for (const r of results) {
    for (const tag of r.tags) {
      if (KNOWN_TASK_IDS.has(tag)) found.add(tag);
    }
  }
  return found;
}

/** Capability tags that at least one row in `results` exposes. Used to
 *  auto-hide checkboxes for caps no current row supports (mirrors the
 *  Quantization / Tasks / Architecture facets). */
function availableCapTags(results: HFSearchResult[]): Set<PresetTag> {
  const found = new Set<PresetTag>();
  for (const r of results) {
    for (const t of capsAsTagSet(capabilitiesFromHFResult(r))) found.add(t);
  }
  return found;
}

// ---------------------------------------------------------------------------
// Sidebar (consumes shared <FacetSidebar>)
// ---------------------------------------------------------------------------

type SectionKey = "quant" | "size" | "arch" | "tasks" | "caps" | "other";

/** Build the Browse-specific facet section definitions for `<FacetSidebar>`.
 *  Section content lives here so the shared component stays generic; only
 *  the rendering machinery (collapse animation, scroll anchoring, legend
 *  styling) is shared. */
function browseFacetSections(
  filters: FilterState,
  setFilters: (updater: (prev: FilterState) => FilterState) => void,
  availableQuants: Set<QuantBucket>,
  availableTasks: Set<string>,
  availableCaps: Set<PresetTag>,
): FacetSectionDef<SectionKey>[] {
  const allQuantOptions: QuantBucket[] = [...KNOWN_QUANTS, "Other"];
  const quantOptions = allQuantOptions.filter((q) => availableQuants.has(q));
  const taskOptions = KNOWN_TASKS.filter((t) => availableTasks.has(t.id));

  return [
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
      render: () =>
        ARCHITECTURES.map((a) => (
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
      key: "tasks",
      icon: IconListCheck,
      title: "Tasks",
      hidden: taskOptions.length === 0,
      render: () =>
        taskOptions.map((t) => (
          <FacetRow
            key={t.id}
            label={t.label}
            checked={filters.tasks.has(t.id)}
            onChange={() =>
              setFilters((prev) => ({ ...prev, tasks: toggleInSet(prev.tasks, t.id) }))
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
      key: "other",
      icon: IconAdjustments,
      title: "Other",
      render: () => (
        <FacetRow
          label="Hide gated"
          checked={filters.hideGated}
          onChange={() =>
            setFilters((prev) => ({ ...prev, hideGated: !prev.hideGated }))
          }
        />
      ),
    },
  ];
}

// ---------------------------------------------------------------------------
// Applied-filters bar (chips builder — bar component is shared)
// ---------------------------------------------------------------------------

const KNOWN_TASK_LABEL = new Map(KNOWN_TASKS.map((t) => [t.id, t.label]));

const ARCH_ICON = IconCpu;
const SIZE_ICON = IconRulerMeasure;
const QUANT_ICON = IconStack2;
const TASK_ICON = IconListCheck;
const OTHER_ICON = IconAdjustments;

/** Translates the current `FilterState` (+ the active search term) into
 *  chips, each carrying its own removal callback. The search chip is always
 *  first so it stays anchored when facets toggle. */
function buildAppliedChips(
  filters: FilterState,
  setFilters: (updater: (prev: FilterState) => FilterState) => void,
  searchQuery: string,
  clearSearch: () => void,
): AppliedChip[] {
  const chips: AppliedChip[] = [];
  if (searchQuery.trim().length > 0) {
    chips.push({
      key: "search",
      label: `Search: ${searchQuery}`,
      icon: IconSearch,
      onRemove: clearSearch,
    });
  }
  for (const q of filters.quants) {
    chips.push({
      key: `q:${q}`,
      label: q,
      icon: QUANT_ICON,
      onRemove: () =>
        setFilters((prev) => ({ ...prev, quants: toggleInSet(prev.quants, q) })),
    });
  }
  for (const s of filters.sizes) {
    chips.push({
      key: `s:${s}`,
      label: SIZE_LABELS[s],
      icon: SIZE_ICON,
      onRemove: () =>
        setFilters((prev) => ({ ...prev, sizes: toggleInSet(prev.sizes, s) })),
    });
  }
  for (const a of filters.archs) {
    chips.push({
      key: `a:${a}`,
      label: a,
      icon: ARCH_ICON,
      onRemove: () =>
        setFilters((prev) => ({ ...prev, archs: toggleInSet(prev.archs, a) })),
    });
  }
  for (const t of filters.tasks) {
    chips.push({
      key: `t:${t}`,
      label: KNOWN_TASK_LABEL.get(t) ?? t,
      icon: TASK_ICON,
      onRemove: () =>
        setFilters((prev) => ({ ...prev, tasks: toggleInSet(prev.tasks, t) })),
    });
  }
  for (const chip of capabilityChips(filters.caps, (next) =>
    setFilters((prev) => ({ ...prev, caps: next })),
  )) {
    chips.push(chip);
  }
  if (filters.hideGated) {
    chips.push({
      key: "o:hideGated",
      label: "Hide gated",
      icon: OTHER_ICON,
      onRemove: () => setFilters((prev) => ({ ...prev, hideGated: false })),
    });
  }
  return chips;
}

// ---------------------------------------------------------------------------
// BrowseTab
// ---------------------------------------------------------------------------

export function BrowseTab() {
  useModelSearch();

  const query = useModelsStore((s) => s.searchQuery);
  const setQuery = useModelsStore((s) => s.setSearchQuery);
  const sort = useModelsStore((s) => s.searchSort);
  const setSort = useModelsStore((s) => s.setSearchSort);
  const loading = useModelsStore((s) => s.searchLoading);
  const results = useModelsStore((s) => s.searchResults);
  const installed = useModelsStore((s) => s.installed);
  const updates = useModelsStore((s) => s.updates);

  const vram = useVram();
  const freeVramMB = vram ? Math.max(0, vram.totalMB - vram.usedMB) : null;

  const [filters, setFilters] = useState<FilterState>(emptyFilters);

  const availableQuants = useMemo(() => availableQuantBuckets(results), [results]);
  const availableTasks = useMemo(() => availableTaskIds(results), [results]);
  const availableCaps = useMemo(() => availableCapTags(results), [results]);
  const filteredResults = useMemo(
    () => applyFilters(results, filters),
    [results, filters],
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
        ? buildAppliedChips(filters, setFilters, query, () => setQuery(""))
        : [],
    [filters, filtersActive, query, setQuery],
  );

  return (
    <Stack gap={0} style={{ flex: 1, minHeight: 0 }}>
      <SavePathStrip />
      <div className={classes.controlBar}>
        <SortChips value={sort as SortValue} onChange={(v) => setSort(v)} />
        <TextInput
          size="sm"
          leftSection={<IconSearch size={14} />}
          placeholder="Search GGUF models on Hugging Face..."
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
          style={{ width: 320 }}
        />
      </div>
      <div className={classes.layout}>
        <Scrollbar variant="thin" className={classes.sidebarScroller}>
          <FacetSidebar
            sections={browseFacetSections(
              filters,
              setFilters,
              availableQuants,
              availableTasks,
              availableCaps,
            )}
          />
        </Scrollbar>
        <Scrollbar variant="thin" overflowX="hidden" className={classes.results}>
          {filtersActive && (
            <AppliedFiltersBar chips={appliedChips} onClearAll={resetFilters} />
          )}
          {loading && <PanelLoading variant="list" rows={6} rowHeight={64} />}
          {!loading && results.length === 0 && <Text c="dimmed">No results.</Text>}
          {!loading && results.length > 0 && filteredResults.length === 0 && (
            <div className={classes.emptyFiltered}>
              <span>No models match the current filters — clear some to see more.</span>
              <Button variant="subtle" size="xs" onClick={resetFilters} disabled={!filtersActive}>
                Clear filters
              </Button>
            </div>
          )}
          <Stack gap="xs">
            {filteredResults.map((r, i) => (
              <ModelResultCard
                key={r.id}
                result={r}
                installed={installed}
                updates={updates}
                freeVramMB={freeVramMB}
                index={i}
              />
            ))}
          </Stack>
        </Scrollbar>
      </div>
    </Stack>
  );
}
