import { useMemo, useState } from "react";
import {
  Button, Divider, Loader, ScrollArea, Select, SquareToggle, Stack, Text, TextInput, Tooltip,
} from "@bonobo/ui";
import { useModelsStore } from "../../stores/modelsStore.js";
import { useVram } from "../../hooks/useVram.js";
import { ModelResultCard } from "./components/ModelResultCard.js";
import { useModelSearch } from "./hooks/useModelSearch.js";
import type { HFSearchResult } from "../../types/modelPortal.js";
import classes from "./BrowseTab.module.css";

// ---------------------------------------------------------------------------
// Facet extraction helpers (derived client-side from searchResults)
// ---------------------------------------------------------------------------

const KNOWN_QUANTS = ["Q4_K_M", "Q5_K_M", "Q6_K", "Q8_0", "IQ4_XS"] as const;
type KnownQuant = (typeof KNOWN_QUANTS)[number];
type QuantBucket = KnownQuant | "Other";

const ARCHITECTURES = ["llama", "qwen2/3", "gemma3", "mistral"] as const;
type Architecture = (typeof ARCHITECTURES)[number];

type SizeBucket = "small" | "medium" | "large"; // <5GB, 5-15GB, >15GB

interface FilterState {
  quants: Set<QuantBucket>;
  sizes: Set<SizeBucket>;
  archs: Set<Architecture>;
  vision: boolean;
  toolCalling: boolean;
  hideGated: boolean;
}

const emptyFilters = (): FilterState => ({
  quants: new Set(),
  sizes: new Set(),
  archs: new Set(),
  vision: false,
  toolCalling: false,
  hideGated: false,
});

function hasActiveFilters(f: FilterState): boolean {
  return (
    f.quants.size > 0
    || f.sizes.size > 0
    || f.archs.size > 0
    || f.vision
    || f.toolCalling
    || f.hideGated
  );
}

function quantFromFilename(filename: string): string | null {
  const m = filename.match(
    /(?:^|[.\-_])(IQ\d(?:_[A-Z0-9]+)*|Q\d(?:_[A-Z0-9]+)*|MXFP\d)(?=\.gguf$|[.\-_])/i,
  );
  return m ? m[1].toUpperCase() : null;
}

function bucketQuant(raw: string | null): QuantBucket {
  if (!raw) return "Other";
  const up = raw.toUpperCase();
  for (const k of KNOWN_QUANTS) {
    if (up === k) return k;
  }
  return "Other";
}

function sizeBucketForBytes(bytes: number): SizeBucket {
  const gb = bytes / 1_000_000_000;
  if (gb < 5) return "small";
  if (gb <= 15) return "medium";
  return "large";
}

/** Architecture derivation. Only tags + repo id are available on search
 *  results; GGUF-level `architecture` is only exposed post-inspect. */
function architecturesFor(result: HFSearchResult): Set<Architecture> {
  const archs = new Set<Architecture>();
  const haystack = `${result.id.toLowerCase()} ${result.tags.join(" ").toLowerCase()}`;
  if (/\bllama\b|\bllama[-_ ]?[234]\b/.test(haystack)) archs.add("llama");
  if (/\bqwen2\b|\bqwen3\b|\bqwen[-_.]?[23]/.test(haystack)) archs.add("qwen2/3");
  if (/\bgemma[-_]?3\b|\bgemma3\b/.test(haystack)) archs.add("gemma3");
  if (/\bmistral\b/.test(haystack)) archs.add("mistral");
  return archs;
}

function hasMmproj(result: HFSearchResult): boolean {
  return result.siblings.some((s) => /mmproj/i.test(s.rfilename));
}

function hasToolCallingHint(result: HFSearchResult): boolean {
  const tagHit = result.tags.some((t) =>
    /tool[-_ ]?(use|call|calling)|function[-_ ]?call/i.test(t),
  );
  if (tagHit) return true;
  // permissive name-based hints
  return /hermes|tool|func/i.test(result.id);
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

    // CAPABILITIES
    if (filters.vision && !hasMmproj(r)) return false;
    if (filters.toolCalling && !hasToolCallingHint(r)) return false;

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

// ---------------------------------------------------------------------------
// Sidebar
// ---------------------------------------------------------------------------

interface FacetSidebarProps {
  filters: FilterState;
  setFilters: (updater: (prev: FilterState) => FilterState) => void;
  availableQuants: Set<QuantBucket>;
  freeVramMB: number | null;
  onClear: () => void;
}

const SIZE_LABELS: Record<SizeBucket, string> = {
  small: "< 5 GB",
  medium: "5–15 GB",
  large: "> 15 GB",
};

function toggleInSet<T>(set: Set<T>, value: T): Set<T> {
  const next = new Set(set);
  if (next.has(value)) next.delete(value);
  else next.add(value);
  return next;
}

function FacetRow({
  label,
  checked,
  onChange,
  disabled = false,
}: {
  label: string;
  checked: boolean;
  onChange: () => void;
  disabled?: boolean;
}) {
  const handleLabelClick = () => {
    if (!disabled) onChange();
  };
  return (
    <div className={classes.facetRow}>
      <span
        role="presentation"
        onClick={handleLabelClick}
        className={`${classes.facetLabel}${disabled ? ` ${classes.disabled}` : ""}`}
      >
        {label}
      </span>
      <SquareToggle
        checked={checked}
        onChange={onChange}
        disabled={disabled}
        size="xs"
        aria-label={label}
      />
    </div>
  );
}

function FacetSidebar({
  filters,
  setFilters,
  availableQuants,
  freeVramMB,
  onClear,
}: FacetSidebarProps) {
  const active = hasActiveFilters(filters);
  const allQuantOptions: QuantBucket[] = [...KNOWN_QUANTS, "Other"];
  const quantOptions = allQuantOptions.filter((q) => availableQuants.has(q));

  return (
    <div className={classes.sidebar}>
      <Tooltip
        label="Available VRAM. The install-fit indicator (FITS/TIGHT/WON'T FIT) includes a 15% headroom factor so the model leaves room for context and activations."
        position="top"
        multiline
        w={260}
      >
        <Text
          className={classes.vramReadout}
          aria-label="Available VRAM. The install-fit indicator (FITS/TIGHT/WON'T FIT) includes a 15% headroom factor so the model leaves room for context and activations."
        >
          VRAM free: {freeVramMB != null ? `${(freeVramMB / 1024).toFixed(1)} GB` : "—"}
        </Text>
      </Tooltip>

      {active && (
        <button type="button" className={classes.clearLink} onClick={onClear}>
          Clear filters
        </button>
      )}

      <Divider />

      {quantOptions.length > 0 && (
        <fieldset className={classes.facetGroup}>
          <legend className={classes.facetLegend}>Quantization</legend>
          {quantOptions.map((q) => (
            <FacetRow
              key={q}
              label={q}
              checked={filters.quants.has(q)}
              onChange={() =>
                setFilters((prev) => ({ ...prev, quants: toggleInSet(prev.quants, q) }))
              }
            />
          ))}
        </fieldset>
      )}

      <fieldset className={classes.facetGroup}>
        <legend className={classes.facetLegend}>Size</legend>
        {(Object.keys(SIZE_LABELS) as SizeBucket[]).map((s) => (
          <FacetRow
            key={s}
            label={SIZE_LABELS[s]}
            checked={filters.sizes.has(s)}
            onChange={() =>
              setFilters((prev) => ({ ...prev, sizes: toggleInSet(prev.sizes, s) }))
            }
          />
        ))}
      </fieldset>

      <fieldset className={classes.facetGroup}>
        <legend className={classes.facetLegend}>Architecture</legend>
        {ARCHITECTURES.map((a) => (
          <FacetRow
            key={a}
            label={a}
            checked={filters.archs.has(a)}
            onChange={() =>
              setFilters((prev) => ({ ...prev, archs: toggleInSet(prev.archs, a) }))
            }
          />
        ))}
      </fieldset>

      <fieldset className={classes.facetGroup}>
        <legend className={classes.facetLegend}>Capabilities</legend>
        <FacetRow
          label="Vision (mmproj)"
          checked={filters.vision}
          onChange={() =>
            setFilters((prev) => ({ ...prev, vision: !prev.vision }))
          }
        />
        <FacetRow
          label="Tool calling"
          checked={filters.toolCalling}
          onChange={() =>
            setFilters((prev) => ({ ...prev, toolCalling: !prev.toolCalling }))
          }
        />
      </fieldset>

      <fieldset className={classes.facetGroup}>
        <legend className={classes.facetLegend}>Other</legend>
        <FacetRow
          label="Hide gated"
          checked={filters.hideGated}
          onChange={() =>
            setFilters((prev) => ({ ...prev, hideGated: !prev.hideGated }))
          }
        />
      </fieldset>
    </div>
  );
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
  const filteredResults = useMemo(
    () => applyFilters(results, filters),
    [results, filters],
  );

  const filtersActive = hasActiveFilters(filters);
  const resetFilters = () => setFilters(emptyFilters());

  return (
    <Stack gap={0} style={{ flex: 1, minHeight: 0 }}>
      <div className={classes.searchBar}>
        <TextInput
          variant="terminal"
          placeholder="Search GGUF models on Hugging Face..."
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
          style={{ flex: 1 }}
        />
        <Select
          value={sort}
          onChange={(v) => v && setSort(v as typeof sort)}
          data={[
            { value: "downloads", label: "Most downloaded" },
            { value: "likes", label: "Most liked" },
            { value: "lastModified", label: "Recently updated" },
          ]}
          style={{ width: 180 }}
        />
      </div>
      <div className={classes.layout}>
        <FacetSidebar
          filters={filters}
          setFilters={setFilters}
          availableQuants={availableQuants}
          freeVramMB={freeVramMB}
          onClear={resetFilters}
        />
        <ScrollArea className={classes.results}>
          {loading && <Loader size="sm" />}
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
            {filteredResults.map((r) => (
              <ModelResultCard
                key={r.id}
                result={r}
                installed={installed}
                updates={updates}
                freeVramMB={freeVramMB}
              />
            ))}
          </Stack>
        </ScrollArea>
      </div>
    </Stack>
  );
}
