import { useState, useCallback, useEffect, useRef } from "react";
import { Stack, Select, Text, Loader } from "@bonobo/ui";
import { HFSearchBar } from "./HFSearchBar.js";
import { HFFilterChips } from "./HFFilterChips.js";
import { HFModelCard } from "./HFModelCard.js";
import { HFDownloads, type DownloadItem } from "./HFDownloads.js";
import { HFCreatePresetModal } from "./HFCreatePresetModal.js";
import { searchModels, saveHFPreset, type HFModelSummary } from "../../services/huggingfaceApi.js";

const SORT_OPTIONS = [
  { value: "downloads", label: "Most Downloads" },
  { value: "likes", label: "Most Likes" },
  { value: "trendingScore", label: "Trending" },
  { value: "lastModified", label: "Recently Updated" },
];

export function HuggingFaceModels() {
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

  useEffect(() => {
    doSearch();
  }, [doSearch]);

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
    <Stack gap="md">
      <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
        <HFSearchBar value={search} onChange={setSearch} />
        <Select
          size="sm"
          style={{ width: 160 }}
          data={SORT_OPTIONS}
          value={sort}
          onChange={(v) => { if (v) setSort(v); }}
        />
      </div>

      <HFFilterChips active={filters} onChange={setFilters} />

      {loading && <Loader size="sm" />}
      {error && <Text c="red" size="sm">{error}</Text>}

      {models.length === 0 && !loading && !error && (
        <Text c="dimmed" size="sm">No models found. Try adjusting your filters.</Text>
      )}

      <Stack gap="xs">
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
    </Stack>
  );
}
