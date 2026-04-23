import { useState, useEffect, useCallback, useMemo } from "react";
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
  const [pendingToggleNames] = useState<Set<string>>(new Set());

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

  const handleToolToggleEnable = (_tool: EnrichedTool, _nextEnabled: boolean) => {
    // No-op in Phase 2
  };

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
