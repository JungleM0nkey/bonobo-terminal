import {
  Divider, Loader, ScrollArea, Select, Stack, Text, TextInput,
} from "@bonobo/ui";
import { useModelsStore } from "../../stores/modelsStore.js";
import { useVram } from "../../hooks/useVram.js";
import { ModelResultCard } from "./components/ModelResultCard.js";
import { useModelSearch } from "./hooks/useModelSearch.js";
import classes from "./BrowseTab.module.css";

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
        <div className={classes.sidebar}>
          <Text size="xs" c="dimmed">Filters coming soon</Text>
          <Divider style={{ margin: "8px 0" }} />
          <Text size="xs" c="dimmed">
            VRAM free: {freeVramMB != null ? `${(freeVramMB / 1024).toFixed(1)} GB` : "—"}
          </Text>
        </div>
        <ScrollArea className={classes.results}>
          {loading && <Loader size="sm" />}
          {!loading && results.length === 0 && <Text c="dimmed">No results.</Text>}
          <Stack gap="xs">
            {results.map((r) => (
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
