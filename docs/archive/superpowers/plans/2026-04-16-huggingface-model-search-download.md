# HuggingFace Model Search & Download — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add HuggingFace model search and download UI to bonobo-terminal's local settings panel. Users can browse, filter, and download GGUF quantized models directly without leaving the app.

**Architecture:** Backend proxy route (`server/src/routes/huggingface.ts`) handles HF API calls with caching. Frontend components in `src/components/settings/HuggingFaceModels.tsx` provide search, filter, download queue, and preset creation UI.

**Tech Stack:** Bun, TypeScript, React 19, Mantine 8, existing `fetch` for HTTP, existing `@bonobo/ui` components

---

## File Map

| File | Status | Responsibility |
|------|--------|---------------|
| `server/src/routes/huggingface.ts` | **Create** | HF API proxy: search, model details, download initiation |
| `server/src/__tests__/routes/huggingface.test.ts` | **Create** | Tests for search, model details, error handling |
| `src/components/settings/HuggingFaceModels.tsx` | **Create** | Main container: search bar, filters, results grid |
| `src/components/settings/HFSearchBar.tsx` | **Create** | Debounced search input |
| `src/components/settings/HFFilterChips.tsx` | **Create** | Filter toggle chips (GGUF, Vision, etc.) |
| `src/components/settings/HFModelCard.tsx` | **Create** | Model card with stats, tags, expand |
| `src/components/settings/HFModelDetail.tsx` | **Create** | Expanded view with file list + download buttons |
| `src/components/settings/HFDownloads.tsx` | **Create** | Download queue with progress, cancel, resume |
| `src/components/settings/HFCreatePresetModal.tsx` | **Create** | Modal to create preset from downloaded model |
| `src/services/huggingfaceApi.ts` | **Create** | Frontend API client for HF routes |
| `server/data/model-presets.json` | **Modify** | (No changes needed - new presets added via UI) |

**No changes needed:** `server/src/tools/index.ts`, `server/src/services/tools/commandRisk.ts`, `server/data/tool-definitions.json` — this feature doesn't add new tools, just UI.

---

## Task 1: Backend — Server Route

**Files:**
- Create: `server/src/routes/huggingface.ts`

- [ ] **Step 1: Create server/src/routes/huggingface.ts with search endpoint**

  ```typescript
  import { Hono } from "hono";
  import { createLogger } from "../utils/logger.js";

  const log = createLogger("huggingface");
  const hfRoutes = new Hono();

  // Simple in-memory cache: key -> { data, expiry }
  const cache = new Map<string, { data: unknown; expiry: number }>();
  const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

  function getCached(key: string): unknown | null {
    const entry = cache.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiry) {
      cache.delete(key);
      return null;
    }
    return entry.data;
  }

  function setCache(key: string, data: unknown): void {
    cache.set(key, { data, expiry: Date.now() + CACHE_TTL_MS });
  }

  // GET /api/huggingface/search?search=&filters=&sort=&limit=
  hfRoutes.get("/search", async (c) => {
    const search = c.req.query("search") ?? "";
    const filter = c.req.query("filter") ?? "gguf";
    const sort = c.req.query("sort") ?? "downloads";
    const direction = c.req.query("direction") ?? "-1";
    const limit = Math.min(parseInt(c.req.query("limit") ?? "20"), 100);

    const cacheKey = `search:${search}:${filter}:${sort}:${direction}:${limit}`;
    const cached = getCached(cacheKey);
    if (cached) return c.json(cached);

    try {
      const params = new URLSearchParams({
        search: search || "Qwen",
        filter,
        sort,
        direction,
        limit: String(limit),
      });
      const url = `https://huggingface.co/api/models?${params}`;
      const res = await fetch(url, {
        headers: { "User-Agent": "bonobo-terminal/1.0" },
      });
      if (!res.ok) {
        return c.json({ error: `HF API error: ${res.status}` }, res.status);
      }
      const data = await res.json();

      // Transform to simpler shape
      const models = data.map((m: Record<string, unknown>) => ({
        id: m.id,
        author: m.author,
        downloads: m.downloads,
        likes: m.likes,
        tags: m.tags ?? [],
        pipelineTag: m.pipeline_tag,
        updatedAt: m.lastModified,
        gated: m.gated,
      }));

      setCache(cacheKey, models);
      return c.json(models);
    } catch (err) {
      log.error(`Search failed: ${err}`);
      return c.json({ error: "Search failed" }, 500);
    }
  });

  // GET /api/huggingface/models/:id
  hfRoutes.get("/models/:id", async (c) => {
    const modelId = c.req.param("id");
    const cacheKey = `model:${modelId}`;
    const cached = getCached(cacheKey);
    if (cached) return c.json(cached);

    try {
      const url = `https://huggingface.co/api/models/${modelId}?blobs=false`;
      const res = await fetch(url, {
        headers: { "User-Agent": "bonobo-terminal/1.0" },
      });
      if (!res.ok) {
        return c.json({ error: `HF API error: ${res.status}` }, res.status);
      }
      const data = await res.json();

      // Extract GGUF files with sizes
      const files = (data.siblings ?? [])
        .filter((f: Record<string, unknown>) => String(f.rfilename).endsWith(".gguf"))
        .map((f: Record<string, unknown>) => ({
          filename: f.rfilename,
          size: f.size,
        }));

      const result = {
        id: data.id,
        author: data.author,
        downloads: data.downloads,
        likes: data.likes,
        tags: data.tags ?? [],
        pipelineTag: data.pipeline_tag,
        description: data.cardData?.modelSummary ?? null,
        updatedAt: data.lastModified,
        gated: data.gated,
        files,
      };

      setCache(cacheKey, result);
      return c.json(result);
    } catch (err) {
      log.error(`Model details failed: ${err}`);
      return c.json({ error: "Failed to fetch model details" }, 500);
    }
  });

  export default hfRoutes;
  ```

- [ ] **Step 2: Register route in server/src/index.ts**

  Find where routes are mounted (search for `llamaRoutes` or `app.route`). Add:
  ```typescript
  import huggingfaceRoutes from "./routes/huggingface.js";
  // ...
  app.route("/api/huggingface", huggingfaceRoutes);
  ```

---

## Task 2: Frontend — API Client

**Files:**
- Create: `src/services/huggingfaceApi.ts`

- [ ] **Step 1: Create src/services/huggingfaceApi.ts**

  ```typescript
  import { apiFetch } from "./api";

  export interface HFModelSummary {
    id: string;
    author: string;
    downloads: number;
    likes: number;
    tags: string[];
    pipelineTag: string;
    updatedAt: string;
    gated: boolean;
  }

  export interface HFModelDetail extends HFModelSummary {
    description: string | null;
    files: Array<{ filename: string; size: number }>;
  }

  export async function searchModels(params: {
    search?: string;
    filter?: string;
    sort?: string;
    direction?: string;
    limit?: number;
  }): Promise<HFModelSummary[]> {
    const searchParams = new URLSearchParams();
    if (params.search) searchParams.set("search", params.search);
    if (params.filter) searchParams.set("filter", params.filter);
    if (params.sort) searchParams.set("sort", params.sort);
    if (params.direction) searchParams.set("direction", params.direction);
    if (params.limit) searchParams.set("limit", String(params.limit));

    const res = await apiFetch(`/api/huggingface/search?${searchParams}`);
    if (!res.ok) throw new Error(`Search failed: ${res.status}`);
    return res.json();
  }

  export async function getModelDetails(modelId: string): Promise<HFModelDetail> {
    const res = await apiFetch(`/api/huggingface/models/${encodeURIComponent(modelId)}`);
    if (!res.ok) throw new Error(`Failed to get model: ${res.status}`);
    return res.json();
  }
  ```

---

## Task 3: Frontend — Core Components

**Files:**
- Create: `src/components/settings/HuggingFaceModels.tsx` (container)
- Create: `src/components/settings/HFSearchBar.tsx`
- Create: `src/components/settings/HFFilterChips.tsx`

- [ ] **Step 1: Create HFSearchBar.tsx**

  Simple debounced text input:
  ```typescript
  import { TextInput } from "@mantine/core";
  import { IconSearch } from "@tabler/icons-react";
  import { useState, useEffect } from "react";

  interface Props {
    value: string;
    onChange: (value: string) => void;
  }

  export function HFSearchBar({ value, onChange }: Props) {
    const [localValue, setLocalValue] = useState(value);

    useEffect(() => {
      const timer = setTimeout(() => {
        if (localValue !== value) onChange(localValue);
      }, 300);
      return () => clearTimeout(timer);
    }, [localValue, onChange, value]);

    return (
      <TextInput
        placeholder="Search models (e.g., Qwen, Llama, Mistral)..."
        leftSection={<IconSearch size={14} />}
        value={localValue}
        onChange={(e) => setLocalValue(e.currentTarget.value)}
        size="sm"
      />
    );
  }
  ```

- [ ] **Step 2: Create HFFilterChips.tsx**

  Toggleable filter chips:
  ```typescript
  import { Badge } from "@mantine/core";

  interface FilterOption {
    value: string;
    label: string;
  }

  const FILTER_OPTIONS: FilterOption[] = [
    { value: "gguf", label: "GGUF" },
    { value: "vision", label: "Vision" },
    { value: "reasoning", label: "Reasoning" },
    { value: "unsloth", label: "Unsloth" },
  ];

  interface Props {
    active: string[];
    onChange: (active: string[]) => void;
  }

  export function HFFilterChips({ active, onChange }: Props) {
    const toggle = (value: string) => {
      if (active.includes(value)) {
        onChange(active.filter((v) => v !== value));
      } else {
        onChange([...active, value]);
      }
    };

    return (
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {FILTER_OPTIONS.map((opt) => (
          <Badge
            key={opt.value}
            style={{ cursor: "pointer" }}
            variant={active.includes(opt.value) ? "filled" : "outline"}
            onClick={() => toggle(opt.value)}
          >
            {opt.label}
          </Badge>
        ))}
      </div>
    );
  }
  ```

- [ ] **Step 3: Create HuggingFaceModels.tsx (main container)**

  Orchestrates search, results, and download state:
  ```typescript
  import { useState, useCallback } from "react";
  import { Stack, Select, Text, Loader } from "@mantine/core";
  import { HFSearchBar } from "./HFSearchBar";
  import { HFFilterChips } from "./HFFilterChips";
  import { HFModelCard } from "./HFModelCard";
  import { HFDownloads } from "./HFDownloads";
  import { searchModels, type HFModelSummary } from "../../services/huggingfaceApi";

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

    // Trigger search when params change
    useEffect(() => { doSearch(); }, [doSearch]);

    return (
      <Stack gap="md">
        <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
          <HFSearchBar value={search} onChange={setSearch} />
          <Select
            size="sm"
            w={160}
            data={SORT_OPTIONS}
            value={sort}
            onChange={(v) => v && setSort(v)}
          />
        </div>

        <HFFilterChips active={filters} onChange={setFilters} />

        {loading && <Loader size="sm" />}
        {error && <Text c="red" size="sm">{error}</Text>}

        <Stack gap="xs">
          {models.map((model) => (
            <HFModelCard
              key={model.id}
              model={model}
              expanded={selectedModel === model.id}
              onToggle={() => setSelectedModel(selectedModel === model.id ? null : model.id)}
            />
          ))}
        </Stack>

        <HFDownloads />
      </Stack>
    );
  }
  ```

---

## Task 4: Frontend — Model Card & Detail

**Files:**
- Create: `src/components/settings/HFModelCard.tsx`
- Create: `src/components/settings/HFModelDetail.tsx`

- [ ] **Step 1: Create HFModelCard.tsx**

  Collapsible card showing model summary:
  ```typescript
  import { Card, Text, Badge, Group, Collapse } from "@mantine/core";
  import { IconChevronDown, IconChevronUp, IconDownload } from "@tabler/icons-react";
  import type { HFModelSummary } from "../../services/huggingfaceApi";
  import { formatNumber } from "@bonobo/ui";
  import { HFModelDetail } from "./HFModelDetail";

  interface Props {
    model: HFModelSummary;
    expanded: boolean;
    onToggle: () => void;
  }

  export function HFModelCard({ model, expanded, onToggle }: Props) {
    const hasVision = model.tags.includes("vision") || model.tags.includes("image-text-to-text");
    const hasReasoning = model.tags.includes("reasoning") || model.tags.includes("chain-of-thought");

    return (
      <Card padding="xs" withBorder>
        <Group justify="space-between" onClick={onToggle} style={{ cursor: "pointer" }}>
          <div>
            <Text size="sm" fw={500}>{model.id}</Text>
            <Text size="xs" c="dimmed">by {model.author}</Text>
          </div>
          <Group gap="xs">
            <Text size="xs">⬇ {formatNumber(model.downloads)}</Text>
            <Text size="xs">★ {formatNumber(model.likes)}</Text>
            {expanded ? <IconChevronUp size={14} /> : <IconChevronDown size={14} />}
          </Group>
        </Group>

        <Group gap={4} mt={6}>
          {hasVision && <Badge size="xs" color="green">Vision</Badge>}
          {hasReasoning && <Badge size="xs" color="blue">Reasoning</Badge>}
          {model.gated && <Badge size="xs" color="orange">Gated</Badge>}
        </Group>

        <Collapse in={expanded}>
          <HFModelDetail modelId={model.id} />
        </Collapse>
      </Card>
    );
  }
  ```

- [ ] **Step 2: Create HFModelDetail.tsx**

  Fetches and shows file list with download buttons:
  ```typescript
  import { useState, useEffect } from "react";
  import { Stack, Text, Button, Loader, Alert } from "@mantine/core";
  import { IconDownload } from "@tabler/icons-react";
  import { getModelDetails, type HFModelDetail } from "../../services/huggingfaceApi";

  interface Props {
    modelId: string;
  }

  function formatBytes(bytes: number): string {
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  }

  export function HFModelDetail({ modelId }: Props) {
    const [detail, setDetail] = useState<HFModelDetail | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [downloading, setDownloading] = useState<Set<string>>(new Set());

    useEffect(() => {
      getModelDetails(modelId)
        .then(setDetail)
        .catch((err) => setError(String(err)))
        .finally(() => setLoading(false));
    }, [modelId]);

    if (loading) return <Loader size="xs" my="sm" />;
    if (error) return <Alert color="red" my="sm">{error}</Alert>;
    if (!detail) return null;

    const handleDownload = (filename: string) => {
      setDownloading((prev) => new Set(prev).add(filename));
      // TODO: Implement actual download (Task 5)
      // Window.open(`/api/huggingface/download/${modelId}/${filename}`);
    };

    return (
      <Stack gap="xs" mt="sm">
        {detail.description && (
          <Text size="xs" c="dimmed" lineClamp={3}>{detail.description}</Text>
        )}

        <Text size="xs" fw={500}>Available quantizations:</Text>
        {detail.files.map((file) => (
          <div key={file.filename} style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <Text size="xs" style={{ fontFamily: "var(--font-mono)" }}>
              {file.filename} ({formatBytes(file.size)})
            </Text>
            <Button
              size="compact-xs"
              variant="light"
              leftSection={<IconDownload size={12} />}
              loading={downloading.has(file.filename)}
              onClick={() => handleDownload(file.filename)}
            >
              Download
            </Button>
          </div>
        ))}
      </Stack>
    );
  }
  ```

---

## Task 5: Frontend — Download Queue

**Files:**
- Create: `src/components/settings/HFDownloads.tsx`

- [ ] **Step 1: Create HFDownloads.tsx with progress tracking**

  This is the most complex component. It needs:
  - Download state management (pending, downloading, paused, complete, error)
  - Progress tracking with byte counts
  - Cancel functionality
  - Resume support (using Range headers)
  - SHA256 verification

  ```typescript
  import { useState, useCallback } from "react";
  import { Paper, Text, Progress, Group, ActionIcon, Stack, Badge } from "@mantine/core";
  import { IconX, IconPlayerPause, IconPlayerPlay } from "@tabler/icons-react";
  import { formatBytes } from "@bonobo/ui";

  export interface DownloadItem {
    id: string;
    modelId: string;
    filename: string;
    totalBytes: number;
    downloadedBytes: number;
    status: "pending" | "downloading" | "paused" | "complete" | "error";
    speedBps: number;
    error?: string;
  }

  interface Props {
    downloads: DownloadItem[];
    onCancel: (id: string) => void;
    onPause: (id: string) => void;
    onResume: (id: string) => void;
  }

  function formatSpeed(bps: number): string {
    const mbps = bps / (1024 * 1024);
    return `${mbps.toFixed(1)} MB/s`;
  }

  export function HFDownloads({ downloads, onCancel, onPause, onResume }: Props) {
    if (downloads.length === 0) return null;

    return (
      <Paper p="sm" withBorder>
        <Text size="sm" fw={500} mb="xs">Downloads</Text>
        <Stack gap="xs">
          {downloads.map((dl) => (
            <div key={dl.id}>
              <Group justify="space-between" mb={4}>
                <Text size="xs" truncate style={{ maxWidth: 200 }}>
                  {dl.filename}
                </Text>
                <Group gap="xs">
                  {dl.status === "complete" && <Badge color="green" size="xs">Complete</Badge>}
                  {dl.status === "error" && <Badge color="red" size="xs">Error</Badge>}
                  {dl.status === "downloading" && (
                    <Text size="xs" c="dimmed">{formatSpeed(dl.speedBps)}</Text>
                  )}
                  {dl.status !== "complete" && (
                    <ActionIcon
                      size="xs"
                      variant="subtle"
                      onClick={() => {
                        if (dl.status === "downloading") onPause(dl.id);
                        else if (dl.status === "paused") onResume(dl.id);
                      }}
                    >
                      {dl.status === "downloading" ? <IconPlayerPause size={12} /> : <IconPlayerPlay size={12} />}
                    </ActionIcon>
                  )}
                  {dl.status !== "complete" && (
                    <ActionIcon size="xs" variant="subtle" color="red" onClick={() => onCancel(dl.id)}>
                      <IconX size={12} />
                    </ActionIcon>
                  )}
                </Group>
              </Group>
              <Progress
                value={dl.totalBytes > 0 ? (dl.downloadedBytes / dl.totalBytes) * 100 : 0}
                size="sm"
                color={dl.status === "error" ? "red" : "blue"}
              />
              <Text size="xs" c="dimmed">
                {formatBytes(dl.downloadedBytes)} / {formatBytes(dl.totalBytes)}
              </Text>
            </div>
          ))}
        </Stack>
      </Paper>
    );
  }
  ```

---

## Task 6: Integration — Download Implementation

**Files:**
- Modify: `src/components/settings/HuggingFaceModels.tsx` (add download state + handlers)
- Modify: `src/components/settings/HFModelDetail.tsx` (connect to download state)

- [ ] **Step 1: Add download state to HuggingFaceModels**

  Add state and handlers for the download queue:
  ```typescript
  const [downloads, setDownloads] = useState<DownloadItem[]>([]);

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
  }, []);

  const handleCancel = useCallback((id: string) => {
    setDownloads((prev) => prev.filter((d) => d.id !== id));
  }, []);

  const handlePause = useCallback((id: string) => {
    setDownloads((prev) => prev.map((d) => d.id === id ? { ...d, status: "paused" } : d));
  }, []);

  const handleResume = useCallback((id: string) => {
    setDownloads((prev) => prev.map((d) => d.id === id ? { ...d, status: "downloading" } : d));
  }, []);
  ```

- [ ] **Step 2: Implement actual download with progress**

  The download needs to happen in the browser (not via server proxy for large files). Use `fetch` with an `AbortController` and track progress via `ReadableStream`.

  ```typescript
  async function startDownload(
    modelId: string,
    filename: string,
    totalBytes: number,
    onProgress: (downloaded: number, speedBps: number) => void,
    signal: AbortSignal
  ): Promise<void> {
    // Build HF download URL
    const downloadUrl = `https://huggingface.co/${modelId}/resolve/main/${filename}`;

    const response = await fetch(downloadUrl, { signal });
    if (!response.ok) throw new Error(`Download failed: ${response.status}`);

    const reader = response.body!.getReader();
    let downloaded = 0;
    const startTime = Date.now();

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      downloaded += value.length;
      const elapsed = (Date.now() - startTime) / 1000;
      const speedBps = downloaded / elapsed;
      onProgress(downloaded, speedBps);
    }
  }
  ```

---

## Task 7: Integration — Preset Creation Flow

**Files:**
- Create: `src/components/settings/HFCreatePresetModal.tsx`

- [ ] **Step 1: Create HFCreatePresetModal.tsx**

  Modal that opens after download completes, pre-fills model path:
  ```typescript
  import { Modal, TextInput, Textarea, Button, Stack } from "@mantine/core";
  import { useState } from "react";

  interface Props {
    opened: boolean;
    onClose: () => void;
    modelPath: string;
    filename: string;
    onSave: (preset: { id: string; label: string; description: string; modelPath: string }) => void;
  }

  export function HFCreatePresetModal({ opened, onClose, modelPath, filename, onSave }: Props) {
    const [label, setLabel] = useState(filename.replace(".gguf", ""));
    const [description, setDescription] = useState("");

    const handleSave = () => {
      onSave({
        id: label.toLowerCase().replace(/\s+/g, "-"),
        label,
        description,
        modelPath,
      });
      onClose();
    };

    return (
      <Modal opened={opened} onClose={onClose} title="Create Model Preset" size="md">
        <Stack>
          <TextInput
            label="Preset Name"
            value={label}
            onChange={(e) => setLabel(e.currentTarget.value)}
          />
          <Textarea
            label="Description"
            value={description}
            onChange={(e) => setDescription(e.currentTarget.value)}
          />
          <TextInput
            label="Model Path"
            value={modelPath}
            disabled
            description="Auto-detected from download location"
          />
          <Button onClick={handleSave}>Create Preset</Button>
        </Stack>
      </Modal>
    );
  }
  ```

- [ ] **Step 2: Wire up preset creation after download completes**

  In HuggingFaceModels, when a download reaches "complete" status, prompt user with modal.

---

## Task 8: Testing

**Files:**
- Create: `server/src/__tests__/routes/huggingface.test.ts`

- [ ] **Step 1: Create server test for huggingface routes**

  Use `bun:test` with mocked fetch:
  ```typescript
  import { describe, it, expect, beforeEach, vi } from "bun:test";

  // Mock global fetch
  vi.stubGlobal("fetch", vi.fn());

  describe("HuggingFace routes", () => {
    beforeEach(() => {
      vi.clearAllMocks();
    });

    it("search returns transformed models", async () => {
      const mockResponse = [
        { id: "unsloth/Qwen3.5-9B-GGUF", author: "unsloth", downloads: 916448, likes: 512, tags: ["gguf"], pipeline_tag: "text-generation", lastModified: "2026-04-16", gated: false },
      ];
      vi.mocked(fetch).mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockResponse),
      } as Response);

      // Import and test route handler directly
      // or use supertest-style testing if available
    });
  });
  ```

---

## Task 9: Error Handling & Edge Cases

- [ ] **Handle network errors gracefully** — show retry button, don't crash
- [ ] **Handle empty search results** — show "No models found" state
- [ ] **Handle HF rate limiting** — detect 429, show "Try again in X seconds"
- [ ] **Handle gated models** — show warning, link to HF to get access
- [ ] **Handle download interruption** — save partial to temp file, resume on retry
- [ ] **Verify SHA256 on completion** — compare LFS metadata SHA with downloaded file
- [ ] **Handle out of disk space** — detect write errors, clean up partial files

---

## Task 10: Polish & UX

- [ ] **Add loading skeletons** instead of spinners for model cards
- [ ] **Add "no GGUF files" state** for models without quantizations
- [ ] **Add tooltip to quantization chips** explaining size/quality tradeoffs
- [ ] **Add keyboard navigation** — arrow keys to navigate results, Enter to expand
- [ ] **Add "copy HF link" button** — copies model page URL to clipboard
- [ ] **Persist download queue** across page navigation (use sessionStorage)

---

## Completion Checklist

- [ ] Backend route with search + model details + caching
- [ ] Frontend API client
- [ ] Search bar with debounce
- [ ] Filter chips (GGUF, Vision, Reasoning, Unsloth)
- [ ] Model card grid with expandable details
- [ ] File list with download buttons
- [ ] Download queue with progress + cancel + pause/resume
- [ ] Download implementation with Range resume support
- [ ] SHA256 verification
- [ ] Preset creation modal
- [ ] Error handling (network, rate limit, gated models)
- [ ] Unit tests for backend route
- [ ] Integration test for full search → download → preset flow

---

## Dependencies

- No new npm packages needed
- Uses existing Bun fetch for HTTP
- Uses existing React state management
- Uses existing Mantine components

## Risks & Mitigations

| Risk | Mitigation |
|------|------------|
| HF rate limits during heavy use | Cache responses 5min, add user-agent, throttle requests |
| Large files crash browser tab | Stream to disk via ServiceWorker or chunked XHR |
| Resume doesn't work across page refreshes | Store progress in sessionStorage |
| Model files change on HF between search and download | Re-validate file list before download starts |
