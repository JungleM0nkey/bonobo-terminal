import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { TextInput } from "@bonobo/ui";
import { IconSearch } from "@tabler/icons-react";
import { apiFetch } from "../../services/api";
import { SettingBlock } from "./SettingSection";
import { ToolCategoryCard } from "./ToolCategoryCard";
import { ToolSchemaModal } from "./ToolSchemaModal";
import type { EnrichedTool } from "./ToolRow";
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
}

export function BuiltinToolsSection({ activeTriggers = [], refreshKey }: BuiltinToolsSectionProps) {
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
      setExpandedCategories(new Set(data.categories.map((c) => c.id)));
      setFetchState("ready");
    } catch {
      setFetchState("error");
    }
  }, []);

  useEffect(() => {
    fetchCatalog();
  }, [fetchCatalog]);

  useEffect(() => {
    fetchCatalog();
  }, [refreshKey]);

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
        t.description.toLowerCase().includes(query)
    );
    return { ...catalog, tools };
  }, [catalog, filterQuery]);

  const handleFilterChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setFilterQuery(e.target.value);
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
      const res = await fetch("/api/toolbox/builtin-tools", {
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
    <>
      <SettingBlock>
        <TextInput
          variant="terminal"
          leftSection={<IconSearch size={14} />}
          placeholder="filter tools..."
          value={filterQuery}
          onChange={handleFilterChange}
        />
      </SettingBlock>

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
    </>
  );
}
