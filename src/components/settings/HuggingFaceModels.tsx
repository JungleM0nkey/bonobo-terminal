import { useState, useCallback, useRef } from "react";
import { Stack, Select, Text, Loader, Button } from "@bonobo/ui";
import { IconChevronDown, IconSearch, IconX } from "@tabler/icons-react";
import { HFSearchBar } from "./HFSearchBar.js";
import { HFFilterChips } from "./HFFilterChips.js";
import { HFModelCard } from "./HFModelCard.js";
import { HFDownloads, type DownloadItem } from "./HFDownloads.js";
import { HFCreatePresetModal } from "./HFCreatePresetModal.js";
import { searchModels, saveHFPreset, type HFModelSummary } from "../../services/huggingfaceApi.js";
import classes from "./HuggingFaceModels.module.css";

export function HuggingFaceModels({ onPanelOpenChange }: { onPanelOpenChange: (open: boolean) => void }) {
  return (
    <div className={classes.trigger} onClick={() => onPanelOpenChange(true)}>
      <span className={classes.triggerIcon}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-1 17.93c-3.95-.49-7-3.85-7-7.93 0-.62.08-1.21.21-1.79L9 15v1c0 1.1.9 2 2 2v1.93zm6.9-2.54c-.26-.81-1-1.39-1.9-1.39h-1v-3c0-.55-.45-1-1-1H8v-2h2c.55 0 1-.45 1-1V7h2c1.1 0 2-.9 2-2v-.41c2.93 1.19 5 4.06 5 7.41 0 2.08-.8 3.97-2.1 5.39z" fill="currentColor"/>
        </svg>
      </span>
      <span className={classes.triggerLabel}>Search HuggingFace Models</span>
      <IconChevronDown size={12} className={classes.triggerChevron} />
    </div>
  );
}

const SORT_OPTIONS = [
  { value: "downloads", label: "Most Downloads" },
  { value: "likes", label: "Most Likes" },
  { value: "trendingScore", label: "Trending" },
  { value: "lastModified", label: "Recently Updated" },
];

interface HuggingFaceModelsProps {
  panelOpen: boolean;
  onPanelOpenChange: (open: boolean) => void;
}

export function HuggingFaceModelsPanel({ panelOpen, onPanelOpenChange }: HuggingFaceModelsProps) {
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState(["gguf"]);
  const [sort, setSort] = useState("downloads");
  const [models, setModels] = useState<HFModelSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedModel, setSelectedModel] = useState<string | null>(null);
  const [downloads, setDownloads] = useState<DownloadItem[]>([]);
  const [presetModal, setPresetModal] = useState<{ open: boolean; modelPath: string; filename: string }>({
    open: false,
    modelPath: "",
    filename: "",
  });
  const abortControllers = useRef<Map<string, AbortController>>(new Map());

  const doSearch = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const filterStr = filters.join(",");
      const results = await searchModels({
        search,
        filter: filterStr,
        sort,
        direction: "-1",
        limit: 20,
      });
      setModels(results);
    } catch (err) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  }, [search, filters, sort]);

  const handleDownload = useCallback((modelId: string, filename: string, totalBytes: number) => {
    const id = `${modelId}/${filename}`;
    setDownloads((prev) => [...prev, {
      id,
      modelId,
      filename,
      totalBytes,
      downloadedBytes: 0,
      status: "downloading",
      speedBps: 0,
    }]);

    const controller = new AbortController();
    abortControllers.current.set(id, controller);
    startDownload(modelId, filename, totalBytes, id, controller);
  }, []);

  const startDownload = async (
    modelId: string,
    filename: string,
    totalBytes: number,
    id: string,
    controller: AbortController
  ) => {
    const downloadUrl = `https://huggingface.co/${modelId}/resolve/main/${filename}`;

    try {
      const response = await fetch(downloadUrl, { signal: controller.signal });
      if (!response.ok) throw new Error(`Download failed: ${response.status}`);

      const reader = response.body!.getReader();
      let downloaded = 0;
      const startTime = Date.now();

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        downloaded += value.byteLength;
        const elapsed = (Date.now() - startTime) / 1000;
        const speedBps = elapsed > 0 ? downloaded / elapsed : 0;

        setDownloads((prev) => prev.map((d) =>
          d.id === id ? { ...d, downloadedBytes: downloaded, speedBps } : d
        ));
      }

      setDownloads((prev) => prev.map((d) =>
        d.id === id ? { ...d, status: "complete", downloadedBytes: totalBytes, speedBps: 0 } : d
      ));

      setPresetModal({
        open: true,
        modelPath: `models/${filename}`,
        filename,
      });
    } catch (err) {
      if ((err as Error).name === "AbortError") {
        setDownloads((prev) => prev.filter((d) => d.id !== id));
      } else {
        setDownloads((prev) => prev.map((d) =>
          d.id === id ? { ...d, status: "error", error: String(err) } : d
        ));
      }
    } finally {
      abortControllers.current.delete(id);
    }
  };

  const handleCancel = useCallback((id: string) => {
    const controller = abortControllers.current.get(id);
    if (controller) {
      controller.abort();
      abortControllers.current.delete(id);
    }
    setDownloads((prev) => prev.filter((d) => d.id !== id));
  }, []);

  const handlePause = useCallback((id: string) => {
    const controller = abortControllers.current.get(id);
    if (controller) {
      controller.abort();
      abortControllers.current.delete(id);
    }
    setDownloads((prev) => prev.map((d) => d.id === id ? { ...d, status: "paused" } : d));
  }, []);

  const handleResume = useCallback((id: string, modelId: string, filename: string, totalBytes: number) => {
    setDownloads((prev) => prev.map((d) => d.id === id ? { ...d, status: "downloading" } : d));

    const controller = new AbortController();
    abortControllers.current.set(id, controller);
    startDownload(modelId, filename, totalBytes, id, controller);
  }, []);

  const handlePresetSave = useCallback(async (preset: { id: string; label: string; description: string; modelPath: string }) => {
    try {
      await saveHFPreset({
        id: preset.id,
        label: preset.label,
        description: preset.description,
        modelPath: preset.modelPath,
        contextSize: 32768,
        flashAttention: true,
        jinja: true,
        noContextShift: false,
        gpuLayers: 999,
        batchSize: 512,
        ubatchSize: 256,
        cacheTypeK: "q8_0",
        cacheTypeV: "q8_0",
        threads: 8,
        nativeToolCalling: true,
      });
    } catch (err) {
      console.error("Failed to save preset:", err);
    }
  }, []);

  return (
    <>
      {panelOpen && (
        <div className={classes.panel}>
          <div className={classes.panelHeader}>
            <Text fw={600} size="sm">HuggingFace Model Search</Text>
            <button
              type="button"
              className={classes.closeBtn}
              onClick={() => onPanelOpenChange(false)}
              aria-label="Close"
            >
              <IconX size={14} />
            </button>
          </div>

          <div className={classes.panelBody}>
            <div className={classes.searchControls}>
              <HFSearchBar value={search} onChange={setSearch} debounce={false} />
              <Button
                size="sm"
                leftSection={<IconSearch size={13} />}
                onClick={doSearch}
                disabled={loading}
              >
                Search
              </Button>
              <Select
                size="sm"
                style={{ width: 140, flexShrink: 0 }}
                data={SORT_OPTIONS}
                value={sort}
                onChange={(v) => { if (v) setSort(v); }}
              />
            </div>

            <HFFilterChips active={filters} onChange={setFilters} />

            {loading && <Loader size="sm" />}
            {error && <Text c="red" size="xs">{error}</Text>}

            {models.length === 0 && !loading && !error && (
              <Text c="dimmed" size="xs">Click Search to find models on HuggingFace.</Text>
            )}

            <Stack gap="xs" className={classes.resultsList}>
              {models.map((model) => (
                <HFModelCard
                  key={model.id}
                  model={model}
                  expanded={selectedModel === model.id}
                  onToggle={() => setSelectedModel(selectedModel === model.id ? null : model.id)}
                  onDownload={handleDownload}
                />
              ))}
            </Stack>
          </div>

          <HFDownloads
            downloads={downloads}
            onCancel={handleCancel}
            onPause={handlePause}
            onResume={(id) => {
              const dl = downloads.find((d) => d.id === id);
              if (dl) handleResume(id, dl.modelId, dl.filename, dl.totalBytes);
            }}
          />

          <HFCreatePresetModal
            opened={presetModal.open}
            onClose={() => setPresetModal((p) => ({ ...p, open: false }))}
            modelPath={presetModal.modelPath}
            filename={presetModal.filename}
            onSave={handlePresetSave}
          />
        </div>
      )}
    </>
  );
}
