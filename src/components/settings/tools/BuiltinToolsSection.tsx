import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { TextInput } from "@bonobo/ui";
import { IconSearch, IconTools } from "@tabler/icons-react";
import { apiFetch } from "../../../services/api.js";
import { SettingSection } from "../SettingSection.js";
import { ToolCategoryCard } from "./ToolCategoryCard.js";
import { ToolSchemaModal } from "./ToolSchemaModal.js";
import { ToolBudgetBar } from "./ToolBudgetBar.js";
import type { EnrichedTool } from "./ToolRow.js";
import classes from "./BuiltinToolsSection.module.css";

/**
 * Collapsible search filter — starts as an 18px icon button (matches
 * `.headerAddBtn` size), expands to a compact terminal-variant TextInput
 * on click/focus. Collapses back when blurred with an empty value.
 * Escape clears + collapses.
 */
interface CollapsibleFilterProps {
  value: string;
  onChange: (value: string) => void;
}

function CollapsibleFilter({ value, onChange }: CollapsibleFilterProps) {
  const [expanded, setExpanded] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const hasValue = value.trim().length > 0;
  const isExpanded = expanded || hasValue;

  const handleIconClick = () => {
    setExpanded(true);
    // Focus on next tick so the input has mounted/expanded
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  const handleBlur = () => {
    if (!hasValue) setExpanded(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      // Stop the event at the DOM level BEFORE anyone else (incl. the
      // @bonobo/ui Drawer's document-level keydown listener) sees it.
      // `e.preventDefault()` + React's `e.stopPropagation()` only stop
      // React's synthetic chain — the Drawer listens on `document`, so it
      // still fires and closes the drawer unless we halt the native event.
      e.nativeEvent.stopImmediatePropagation();
      e.preventDefault();
      e.stopPropagation();
      onChange("");
      setExpanded(false);
      inputRef.current?.blur();
    }
  };

  return (
    <div
      className={classes.filterWrap}
      data-expanded={isExpanded || undefined}
    >
      {!isExpanded && (
        <button
          type="button"
          className={classes.filterIconBtn}
          onClick={handleIconClick}
          title="Filter tools"
          aria-label="Filter tools"
        >
          <IconSearch size={12} />
        </button>
      )}
      <div className={classes.filterInputSlot}>
        <TextInput
          ref={inputRef}
          variant="terminal"
          leftSection={<IconSearch size={12} />}
          placeholder="filter tools..."
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={handleBlur}
          onKeyDown={handleKeyDown}
        />
      </div>
    </div>
  );
}

interface ToolCategoryMeta {
  id: string;
  label: string;
  order: number;
}

interface ToolCatalogResponse {
  tools: EnrichedTool[];
  categories: ToolCategoryMeta[];
  disabledTools: string[];
}

type FetchState = "loading" | "ready" | "error";

interface BuiltinToolsSectionProps {
  activeTriggers?: string[];
  refreshKey?: number;
  onTriggersLoaded?: (triggers: string[]) => void;
}

export function BuiltinToolsSection({ activeTriggers = [], refreshKey, onTriggersLoaded }: BuiltinToolsSectionProps) {
  const [fetchState, setFetchState] = useState<FetchState>("loading");
  const [catalog, setCatalog] = useState<ToolCatalogResponse | null>(null);
  const [filterQuery, setFilterQuery] = useState("");
  const [expandedCategories, setExpandedCategories] = useState<Set<string>>(() => new Set());
  const [selectedToolName, setSelectedToolName] = useState<string | null>(null);
  const [pendingToggleNames, setPendingToggleNames] = useState<Set<string>>(new Set());
  const [toggleErrors, setToggleErrors] = useState<Map<string, string>>(new Map());
  const errorTimerRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const fetchCatalog = useCallback(async () => {
    setFetchState("loading");
    try {
      const res = await apiFetch("/api/toolbox/tools");
      if (!res.ok) {
        setFetchState("error");
        return;
      }
      const data = (await res.json()) as ToolCatalogResponse;
      setCatalog(data);
      setExpandedCategories(new Set());
      setFetchState("ready");
    } catch {
      setFetchState("error");
    }
  }, []);

  // Single effect covers both mount AND parent-triggered refresh (via
  // `refreshKey`). React de-dupes by dep array, so this fires once on mount
  // and again whenever `refreshKey` or `fetchCatalog` changes — no double
  // fetch on first render.
  useEffect(() => {
    fetchCatalog();
  }, [fetchCatalog, refreshKey]);

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        fetchCatalog();
      }
    };
    const handleFocus = () => {
      fetchCatalog();
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("focus", handleFocus);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("focus", handleFocus);
    };
  }, [fetchCatalog]);

  const filteredCatalog = useMemo(() => {
    if (!catalog) return null;
    if (!filterQuery.trim()) return catalog;

    const query = filterQuery.toLowerCase();
    const tools = catalog.tools.filter(
      (t) =>
        t.name.toLowerCase().includes(query) ||
        t.description.toLowerCase().includes(query) ||
        (t.title?.toLowerCase().includes(query) ?? false)
    );
    return { ...catalog, tools };
  }, [catalog, filterQuery]);

  const handleFilterChange = (next: string) => {
    setFilterQuery(next);
  };

  const toggleCategory = (categoryId: string) => {
    setExpandedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(categoryId)) next.delete(categoryId);
      else next.add(categoryId);
      return next;
    });
  };

  const handleToolClick = (tool: EnrichedTool) => {
    setSelectedToolName(tool.name);
  };

  const handleToolToggleEnable = useCallback(async (tool: EnrichedTool, nextEnabled: boolean) => {
    setPendingToggleNames((prev) => {
      const next = new Set(prev);
      if (nextEnabled) next.add(tool.name);
      else next.delete(tool.name);
      return next;
    });

    const currentDisabled = new Set(catalog?.disabledTools ?? []);
    if (nextEnabled) currentDisabled.delete(tool.name);
    else currentDisabled.add(tool.name);

    try {
      const res = await apiFetch("/api/toolbox/builtin-tools", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ builtinTools: [...currentDisabled] }),
      });
      if (!res.ok) throw new Error("save failed");
      setPendingToggleNames((prev) => {
        const next = new Set(prev);
        next.delete(tool.name);
        return next;
      });
      setCatalog((prev) => prev ? { ...prev, disabledTools: [...currentDisabled] } : prev);
    } catch {
      setPendingToggleNames((prev) => {
        const next = new Set(prev);
        next.delete(tool.name);
        return next;
      });
      const existing = errorTimerRef.current.get(tool.name);
      if (existing) clearTimeout(existing);
      const timer = setTimeout(() => {
        setToggleErrors((prev) => {
          const next = new Map(prev);
          next.delete(tool.name);
          return next;
        });
      }, 2000);
      errorTimerRef.current.set(tool.name, timer);
      setToggleErrors((prev) => {
        const next = new Map(prev);
        next.set(tool.name, "save failed — try again");
        return next;
      });
    }
  }, [catalog]);

  const sortedCategories = useMemo(() => {
    if (!filteredCatalog) return [];
    return [...filteredCatalog.categories].sort((a, b) => a.order - b.order);
  }, [filteredCatalog]);

  const categoriesWithTools = useMemo(() => {
    if (!filteredCatalog) return [];
    return sortedCategories.map((cat) => ({
      category: cat,
      tools: filteredCatalog.tools.filter((t) => t.category === cat.id),
    }));
  }, [filteredCatalog, sortedCategories]);

  const isFiltering = filterQuery.trim() !== "";
  const hasAnyTools = categoriesWithTools.some((c) => c.tools.length > 0);

  return (
    <SettingSection
      icon={<IconTools size={12} />}
      title="Built-in Tools"
      action={<CollapsibleFilter value={filterQuery} onChange={handleFilterChange} />}
    >
      <ToolBudgetBar onTriggersLoaded={onTriggersLoaded} />

      {fetchState === "loading" && (
        <div className={classes.skeletonList}>
          <div className={classes.skeletonCard} />
          <div className={classes.skeletonCard} />
          <div className={classes.skeletonCard} />
        </div>
      )}

      {fetchState === "error" && (
        <div className={classes.errorState}>
          <span>failed to load tools</span>
          <button type="button" className={classes.retryBtn} onClick={fetchCatalog}>
            retry
          </button>
        </div>
      )}

      {fetchState === "ready" && !hasAnyTools && (
        <div className={classes.empty}>no tools match &quot;{filterQuery}&quot;</div>
      )}

      {fetchState === "ready" && (
        <div className={classes.categoryList}>
          {categoriesWithTools.map(({ category, tools }) => {
            if (tools.length === 0) return null;
            const isExpanded = isFiltering || expandedCategories.has(category.id);
            return (
              <ToolCategoryCard
                key={category.id}
                label={category.label}
                tools={tools}
                activeTriggers={activeTriggers}
                isExpanded={isExpanded}
                onToggleExpand={() => toggleCategory(category.id)}
                onToolClick={handleToolClick}
                onToolToggleEnable={handleToolToggleEnable}
                pendingToggleNames={pendingToggleNames}
                toggleErrors={toggleErrors}
              />
            );
          })}
        </div>
      )}

      <ToolSchemaModal
        toolName={selectedToolName}
        tools={catalog?.tools ?? []}
        onClose={() => setSelectedToolName(null)}
      />
    </SettingSection>
  );
}
