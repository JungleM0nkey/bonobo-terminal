import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { apiFetch } from "../../../services/api.js";
import { BuiltinCategorySection } from "./BuiltinCategorySection.js";
import { ToolSchemaModal } from "./ToolSchemaModal.js";
import { ToolBudgetBar } from "./ToolBudgetBar.js";
import { VideoModelSelector } from "../models/VideoModelSelector.js";
import { SettingsSkeleton } from "../shared/SettingsSkeleton.js";
import type { EnrichedTool } from "./types.js";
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
   *  the section filters its tool list by name/title/description AND forces
   *  every category section open so matches stay visible. */
  filterQuery?: string;
  /** Whether the section is visible at all. When the parent scope is
   *  "external", the parent passes `hidden` and the section returns null
   *  (rather than rendering an empty body). */
  hidden?: boolean;
}

export function BuiltinToolsSection({
  activeTriggers = [],
  refreshKey,
  onTriggersLoaded,
  filterQuery = "",
  hidden = false,
}: BuiltinToolsSectionProps) {
  const [fetchState, setFetchState] = useState<FetchState>("loading");
  const [catalog, setCatalog] = useState<ToolCatalogResponse | null>(null);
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
      setFetchState("ready");
    } catch {
      setFetchState("error");
    }
  }, []);

  useEffect(() => {
    fetchCatalog();
  }, [fetchCatalog, refreshKey]);

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") fetchCatalog();
    };
    const handleFocus = () => fetchCatalog();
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

  const handleToolClick = (tool: EnrichedTool) => {
    setSelectedToolName(tool.name);
  };

  const handleToolToggleEnable = useCallback(
    async (tool: EnrichedTool, nextEnabled: boolean) => {
      // Mark the tool as pending FOR THE DURATION of the network call,
      // regardless of which direction the toggle is going. (The previous
      // version only marked enables, leaving disables interactive while
      // their PUT was in flight.)
      setPendingToggleNames((prev) => {
        const next = new Set(prev);
        next.add(tool.name);
        return next;
      });

      const currentDisabled = new Set(catalog?.disabledTools ?? []);
      if (nextEnabled) currentDisabled.delete(tool.name);
      else currentDisabled.add(tool.name);

      const clearPending = () =>
        setPendingToggleNames((prev) => {
          const next = new Set(prev);
          next.delete(tool.name);
          return next;
        });

      try {
        const res = await apiFetch("/api/toolbox/builtin-tools", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ builtinTools: [...currentDisabled] }),
        });
        if (!res.ok) throw new Error("save failed");
        clearPending();
        setCatalog((prev) =>
          prev
            ? {
                ...prev,
                disabledTools: [...currentDisabled],
                tools: prev.tools.map((t) =>
                  t.name === tool.name ? { ...t, enabled: nextEnabled } : t,
                ),
              }
            : prev,
        );
      } catch {
        clearPending();
        const existing = errorTimerRef.current.get(tool.name);
        if (existing) clearTimeout(existing);
        const timer = setTimeout(() => {
          setToggleErrors((prev) => {
            const next = new Map(prev);
            next.delete(tool.name);
            return next;
          });
          errorTimerRef.current.delete(tool.name);
        }, 2000);
        errorTimerRef.current.set(tool.name, timer);
        setToggleErrors((prev) => {
          const next = new Map(prev);
          next.set(tool.name, "save failed — try again");
          return next;
        });
      }
    },
    [catalog],
  );

  // Cancel any pending error-clear timers on unmount so the setTimeout
  // closures don't fire setToggleErrors against a torn-down component.
  useEffect(() => {
    return () => {
      for (const t of errorTimerRef.current.values()) clearTimeout(t);
      errorTimerRef.current.clear();
    };
  }, []);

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
    <div className={classes.root}>
      <ToolBudgetBar onTriggersLoaded={onTriggersLoaded} />

      {fetchState === "loading" && <SettingsSkeleton label="Loading tools" />}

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

      {fetchState === "ready" &&
        categoriesWithTools.map(({ category, tools }) => {
          if (tools.length === 0) return null;
          const extraBodies =
            category.id === "media"
              ? { generate_video: <VideoModelSelector /> }
              : undefined;
          return (
            <BuiltinCategorySection
              key={category.id}
              categoryId={category.id}
              label={category.label}
              tools={tools}
              activeTriggers={activeTriggers}
              onToolClick={handleToolClick}
              onToolToggleEnable={handleToolToggleEnable}
              pendingToggleNames={pendingToggleNames}
              toggleErrors={toggleErrors}
              forceOpen={isFiltering}
              extraBodies={extraBodies}
            />
          );
        })}

      <ToolSchemaModal
        toolName={selectedToolName}
        tools={catalog?.tools ?? []}
        onClose={() => setSelectedToolName(null)}
      />
    </div>
  );
}
