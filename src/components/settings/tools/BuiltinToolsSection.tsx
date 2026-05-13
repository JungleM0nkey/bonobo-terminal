import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { IconTools } from "@tabler/icons-react";
import { apiFetch } from "../../../services/api.js";
import { SettingSection } from "../SettingSection.js";
import { ToolCategoryCard } from "./ToolCategoryCard.js";
import { ToolSchemaModal } from "./ToolSchemaModal.js";
import { ToolBudgetBar } from "./ToolBudgetBar.js";
import { VideoModelSelector } from "../models/VideoModelSelector.js";
import type { EnrichedTool } from "./ToolRow.js";
import classes from "./BuiltinToolsSection.module.css";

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
  /** Search string from the toolbox-tab top-level filter. When non-empty,
   *  the section filters its tool list by name/title/description. */
  filterQuery?: string;
  /** Whether the section is visible at all. When the parent scope is
   *  "external", the parent passes `hidden` and the section returns null
   *  (rather than rendering an empty body). */
  hidden?: boolean;
  /** Forwarded to the inner `<SettingSection tight>` so the section stacks
   *  flush against whatever's directly above it (the toolbox filter bar). */
  tight?: boolean;
}

export function BuiltinToolsSection({
  activeTriggers = [],
  refreshKey,
  onTriggersLoaded,
  filterQuery = "",
  hidden = false,
  tight = false,
}: BuiltinToolsSectionProps) {
  const [fetchState, setFetchState] = useState<FetchState>("loading");
  const [catalog, setCatalog] = useState<ToolCatalogResponse | null>(null);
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

  if (hidden) return null;

  return (
    <SettingSection
      icon={<IconTools size={12} />}
      title="Built-in Tools"
      subheader={<ToolBudgetBar onTriggersLoaded={onTriggersLoaded} />}
      tight={tight}
    >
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
            // Per-tool sub-rows. Currently only generate_video has one; the
            // map is passed to every category but only the matching row
            // picks it up by name.
            const subRows = category.id === "media"
              ? { generate_video: <VideoModelSelector /> }
              : undefined;
            return (
              <ToolCategoryCard
                key={category.id}
                categoryId={category.id}
                label={category.label}
                tools={tools}
                activeTriggers={activeTriggers}
                isExpanded={isExpanded}
                onToggleExpand={() => toggleCategory(category.id)}
                onToolClick={handleToolClick}
                onToolToggleEnable={handleToolToggleEnable}
                pendingToggleNames={pendingToggleNames}
                toggleErrors={toggleErrors}
                subRows={subRows}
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
