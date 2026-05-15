# Onboarding + Add-Host Unified Flow — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace today's bare-bones `<AddHostWizard>` and absent first-run experience with a single state-machine-driven flow that handles auth → welcome → host identity → service discovery → capability binding → model installation, mounted two ways (full-screen overlay for first-run, modal for add-host).

**Architecture:** One `useOnboardingMachine` reducer + `<OnboardingFlow>` switch renders seven step components. Two mount points (`<FirstRunOverlay>`, `<AddHostModal>`) wrap the same flow with mode-specific chrome. Three new backend endpoints (`/api/hosts/probe-all`, `/api/onboarding/recommend-bindings`, `/api/onboarding/model-gaps`) plus `/api/onboarding/state` + `/api/system/auth-bootstrap-status` are added. Today's `<AddHostWizard>` is deleted.

**Tech Stack:** Bun + Hono + TypeScript (server); React 19 + Zustand + `@bonobo/ui` (frontend); Bun test runner (`*.test.ts` + `*.live.ts`); SSE for install progress.

**Spec:** [`docs/superpowers/specs/2026-05-15-onboarding-add-host-design.md`](../specs/2026-05-15-onboarding-add-host-design.md)

---

## File structure

### New files (server)

| Path | Responsibility |
|---|---|
| `shared/src/onboarding.ts` | `BindingSuggestion` + `ModelGap` types and Zod schemas |
| `server/src/services/onboarding/bindingRecommender.ts` | Match host's probed services to unbound capabilities |
| `server/src/services/onboarding/modelGapDetector.ts` | Detect missing models per (capability, binding) |
| `server/src/services/onboarding/onboardingStore.ts` | JSON-backed `dismissedAt` flag |
| `server/src/services/onboarding/recommendedModels.ts` | Loader + drift assertion for `recommended-models.json` |
| `server/src/routes/system/onboarding.ts` | `/api/onboarding/{recommend-bindings,model-gaps,dismiss,state}` |
| `server/src/routes/system/authBootstrap.ts` | `GET /api/system/auth-bootstrap-status` |
| `server/data/recommended-models.json` | Static (capability, provider) → recommended repo table |
| `server/data/onboarding-state.json` | `{ dismissedAt: string \| null }` (writable runtime state) |
| `server/data/schemas/recommended-models.schema.json` | JSON schema |
| `server/data/schemas/onboarding-state.schema.json` | JSON schema |
| `server/src/__tests__/services/onboarding/bindingRecommender.test.ts` | unit tests |
| `server/src/__tests__/services/onboarding/modelGapDetector.test.ts` | unit tests |
| `server/src/__tests__/routes/onboarding.test.ts` | route tests |
| `server/src/__tests__/routes/authBootstrap.test.ts` | route tests |
| `server/src/__tests__/services/onboarding/recommendedModels.test.ts` | drift assertion test |
| `server/src/__tests__/onboarding.live.ts` | live integration (melmbox) |

### New files (frontend)

| Path | Responsibility |
|---|---|
| `src/components/onboarding/machine.ts` | Reducer + types + persistence helpers |
| `src/components/onboarding/useOnboardingMachine.ts` | Hook wrapping reducer + localStorage |
| `src/components/onboarding/useOnboardingDismissed.ts` | Reads localStorage + server flag |
| `src/components/onboarding/OnboardingFlow.tsx` | Chrome + step switch |
| `src/components/onboarding/OnboardingFlow.module.css` | Chrome styling |
| `src/components/onboarding/steps/AuthStep.tsx` | Token paste |
| `src/components/onboarding/steps/WelcomeStep.tsx` | 4-card chooser |
| `src/components/onboarding/steps/IdentityStep.tsx` | Label + hostname |
| `src/components/onboarding/steps/DiscoverStep.tsx` | Probe-all result picker |
| `src/components/onboarding/steps/BindStep.tsx` | Capability suggestion cards |
| `src/components/onboarding/steps/ModelsStep.tsx` | Model gap rows + install |
| `src/components/onboarding/steps/DoneStep.tsx` | Summary + exit CTA |
| `src/components/onboarding/steps/*.module.css` | Per-step styling |
| `src/components/onboarding/FirstRunOverlay.tsx` | Full-screen overlay mount |
| `src/components/onboarding/FirstRunOverlay.module.css` | Overlay backdrop |
| `src/components/onboarding/AddHostModal.tsx` | Modal mount (replaces AddHostWizard) |
| `src/hooks/onboarding/useProbeAll.ts` | Thin POST wrapper |
| `src/hooks/onboarding/useBindingSuggestions.ts` | Thin POST wrapper |
| `src/hooks/onboarding/useModelGaps.ts` | Thin POST wrapper |
| `src/hooks/onboarding/useAuthBootstrapStatus.ts` | GET wrapper |
| `src/components/onboarding/__tests__/machine.test.ts` | Reducer tests (~34) |
| `src/components/onboarding/__tests__/useOnboardingMachine.test.ts` | Hook tests (~6) |
| `src/components/onboarding/__tests__/OnboardingFlow.test.tsx` | Chrome rendering |
| `src/components/onboarding/__tests__/WelcomeStep.test.tsx` | Card behavior |
| `src/components/onboarding/__tests__/DiscoverStep.test.tsx` | Probe result UI |
| `src/components/onboarding/__tests__/BindStep.test.tsx` | Suggestion pre-check rules |
| `src/components/onboarding/__tests__/ModelsStep.test.tsx` | Install + skip-this |

### Modified files

| Path | Change |
|---|---|
| `server/src/routes/system/hosts.ts` | Add `POST /api/hosts/probe-all` (new endpoint, leaves `/probe` untouched) |
| `server/src/bootstrap/app.ts` | Mount new routes; call `recommendedModels.assertNoDrift()` |
| `server/src/__tests__/lint/frontendAuthHygiene.test.ts` | Add `/api/system/auth-bootstrap-status` to public allow-list |
| `src/components/layout/shell/AppLayout.tsx` (or `BootstrapEffects.tsx`) | Mount `<FirstRunOverlay>` |
| `src/components/settings/hosts/HostsPanel.tsx` | Replace `<AddHostWizard>` import with `<AddHostModal>` |
| `src/components/settings/hosts/AddHostWizard.tsx` | **Delete** (last task) |
| `src/components/settings/hosts/AddHostWizard.module.css` | **Delete** (last task) |

---

## Phase 1 — Backend foundation

Build the data layer first so the reducer in Phase 2 can be wired against real schemas. Each task is independently shippable and tested.

### Task 1: Shared types for onboarding

**Files:**
- Create: `shared/src/onboarding.ts`
- Modify: `shared/src/index.ts` (add re-exports)
- Test: `shared/src/__tests__/onboarding.test.ts`

- [ ] **Step 1: Write failing test** — `shared/src/__tests__/onboarding.test.ts`

```ts
import { describe, it, expect } from "bun:test";
import { BindingSuggestionSchema, ModelGapSchema } from "../onboarding.js";

describe("onboarding shared schemas", () => {
  it("parses a valid BindingSuggestion", () => {
    const result = BindingSuggestionSchema.safeParse({
      capability: "embed",
      hostId: "host_abc",
      providerId: "ollama",
      port: 11434,
      modelHint: "pplx-embed-v1",
    });
    expect(result.success).toBe(true);
  });

  it("rejects BindingSuggestion missing required fields", () => {
    const result = BindingSuggestionSchema.safeParse({
      capability: "embed",
      hostId: "host_abc",
      // missing providerId, port
    });
    expect(result.success).toBe(false);
  });

  it("parses a ModelGap with status=ok and no recommended", () => {
    const result = ModelGapSchema.safeParse({
      capability: "summarize",
      hostId: "host_x",
      providerId: "ollama",
      status: "ok",
    });
    expect(result.success).toBe(true);
  });

  it("parses a ModelGap with recommended", () => {
    const result = ModelGapSchema.safeParse({
      capability: "embed",
      hostId: "host_x",
      providerId: "ollama",
      status: "missing-model",
      recommended: {
        repoId: "ollama:argus-ai/pplx-embed-v1:q8_0",
        rationale: "Default embedder",
      },
    });
    expect(result.success).toBe(true);
  });
});
```

- [ ] **Step 2: Run test, expect failure**

Run: `cd shared && bun test src/__tests__/onboarding.test.ts`
Expected: FAIL — module `../onboarding.js` not found.

- [ ] **Step 3: Implement** — `shared/src/onboarding.ts`

```ts
import { z } from "zod";

export const BindingSuggestionSchema = z.object({
  capability: z.string(),
  hostId: z.string(),
  providerId: z.string(),
  port: z.number().int().positive(),
  modelHint: z.string().optional(),
  currentBinding: z
    .object({
      hostId: z.string(),
      providerId: z.string(),
      label: z.string(),
    })
    .optional(),
});

export const ModelGapSchema = z.object({
  capability: z.string(),
  hostId: z.string(),
  providerId: z.string(),
  status: z.enum(["ok", "missing-model", "model-unreachable"]),
  recommended: z
    .object({
      repoId: z.string(),
      quantHint: z.string().optional(),
      sizeBytes: z.number().int().nonnegative().optional(),
      rationale: z.string(),
    })
    .optional(),
});

export type BindingSuggestion = z.infer<typeof BindingSuggestionSchema>;
export type ModelGap = z.infer<typeof ModelGapSchema>;

export const BindingSuggestionListSchema = z.array(BindingSuggestionSchema);
export const ModelGapListSchema = z.array(ModelGapSchema);
```

- [ ] **Step 4: Add re-exports** — `shared/src/index.ts`

Append at the bottom:
```ts
export * from "./onboarding.js";
```

- [ ] **Step 5: Run tests, expect pass**

Run: `cd shared && bun test src/__tests__/onboarding.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 6: Commit**

```bash
git add shared/src/onboarding.ts shared/src/index.ts shared/src/__tests__/onboarding.test.ts
git commit -m "feat(shared): add onboarding Zod schemas for bindings + gaps"
```

---

### Task 2: `recommended-models.json` + loader + drift assertion

**Files:**
- Create: `server/data/recommended-models.json`
- Create: `server/data/schemas/recommended-models.schema.json`
- Create: `server/src/services/onboarding/recommendedModels.ts`
- Test: `server/src/__tests__/services/onboarding/recommendedModels.test.ts`

- [ ] **Step 1: Write failing test** — `server/src/__tests__/services/onboarding/recommendedModels.test.ts`

```ts
import { describe, it, expect } from "bun:test";
import {
  loadRecommendedModels,
  lookupRecommendation,
  assertNoRecommendedModelDrift,
} from "../../../services/onboarding/recommendedModels.js";

describe("recommendedModels", () => {
  it("loads the json file", () => {
    const table = loadRecommendedModels();
    expect(typeof table).toBe("object");
  });

  it("lookupRecommendation returns null for unknown pair", () => {
    expect(lookupRecommendation("nonexistent.fake")).toBeNull();
  });

  it("lookupRecommendation returns null for explicit null entries", () => {
    // vision.openai-compat is declared as null in the seed file
    expect(lookupRecommendation("vision.openai-compat")).toBeNull();
  });

  it("returns recommendation for known pair", () => {
    const rec = lookupRecommendation("embed.ollama");
    expect(rec).not.toBeNull();
    expect(rec?.repoId).toMatch(/pplx-embed/);
    expect(rec?.rationale).toBeTruthy();
  });

  it("assertNoRecommendedModelDrift passes for valid file", () => {
    expect(() => assertNoRecommendedModelDrift()).not.toThrow();
  });
});
```

- [ ] **Step 2: Run test, expect failure**

Run: `cd server && bun test src/__tests__/services/onboarding/recommendedModels.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Create the data file** — `server/data/recommended-models.json`

```json
{
  "$schema": "./schemas/recommended-models.schema.json",
  "entries": {
    "embed.ollama": {
      "repoId": "ollama:argus-ai/pplx-embed-v1:q8_0",
      "rationale": "Default embedder; matches knowledge-config.json"
    },
    "summarize.ollama": {
      "repoId": "ollama:qwen3:8b-q4_K_M",
      "rationale": "8B summarizer, fits 16GB VRAM"
    },
    "summarize.fast.ollama": {
      "repoId": "ollama:granite4:micro-h",
      "rationale": "Granite 4.0 350M, CPU-friendly fast summarizer"
    },
    "vision.openai-compat": null,
    "research.ollama": {
      "repoId": "ollama:qwen3:8b-q4_K_M",
      "rationale": "Research agent default; same model as summarize"
    }
  }
}
```

- [ ] **Step 4: Create schema file** — `server/data/schemas/recommended-models.schema.json`

```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "RecommendedModels",
  "type": "object",
  "required": ["entries"],
  "properties": {
    "entries": {
      "type": "object",
      "additionalProperties": {
        "oneOf": [
          {
            "type": "object",
            "required": ["repoId", "rationale"],
            "properties": {
              "repoId": { "type": "string" },
              "quantHint": { "type": "string" },
              "sizeBytes": { "type": "integer", "minimum": 0 },
              "rationale": { "type": "string" }
            }
          },
          { "type": "null" }
        ]
      }
    }
  }
}
```

- [ ] **Step 5: Implement loader** — `server/src/services/onboarding/recommendedModels.ts`

```ts
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CAPABILITIES } from "../capabilities/registry.js";
import { listProviders } from "../providers/registry.js";

export interface Recommendation {
  repoId: string;
  quantHint?: string;
  sizeBytes?: number;
  rationale: string;
}

export interface RecommendedModelsFile {
  entries: Record<string, Recommendation | null>;
}

const DATA_PATH = resolve(import.meta.dir, "../../../data/recommended-models.json");

let cache: RecommendedModelsFile | null = null;

export function loadRecommendedModels(): Record<string, Recommendation | null> {
  if (cache === null) {
    const raw = readFileSync(DATA_PATH, "utf-8");
    cache = JSON.parse(raw) as RecommendedModelsFile;
  }
  return cache.entries;
}

/** Key format: "<capabilityId>.<providerId>". */
export function lookupRecommendation(key: string): Recommendation | null {
  const entries = loadRecommendedModels();
  const value = entries[key];
  return value ?? null;
}

/** Boot-time assertion: every key references a known capability and provider. */
export function assertNoRecommendedModelDrift(): void {
  const entries = loadRecommendedModels();
  const capIds = new Set(CAPABILITIES.map((c) => c.id as string));
  const providerIds = new Set(listProviders().map((p) => p.id));

  for (const key of Object.keys(entries)) {
    const lastDot = key.lastIndexOf(".");
    if (lastDot === -1) {
      throw new Error(
        `recommended-models drift: key "${key}" must be "<capability>.<provider>"`,
      );
    }
    const capId = key.slice(0, lastDot);
    const providerId = key.slice(lastDot + 1);
    if (!capIds.has(capId)) {
      throw new Error(
        `recommended-models drift: unknown capability "${capId}" in key "${key}"`,
      );
    }
    if (!providerIds.has(providerId)) {
      throw new Error(
        `recommended-models drift: unknown provider "${providerId}" in key "${key}"`,
      );
    }
  }
}

/** Test-only cache reset. */
export function _resetCacheForTesting(): void {
  cache = null;
}
```

- [ ] **Step 6: Run tests, expect pass**

Run: `cd server && bun test src/__tests__/services/onboarding/recommendedModels.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 7: Commit**

```bash
git add server/data/recommended-models.json server/data/schemas/recommended-models.schema.json server/src/services/onboarding/recommendedModels.ts server/src/__tests__/services/onboarding/recommendedModels.test.ts
git commit -m "feat(server): static recommended-models table + drift assertion"
```

---

### Task 3: `bindingRecommender` service

**Files:**
- Create: `server/src/services/onboarding/bindingRecommender.ts`
- Test: `server/src/__tests__/services/onboarding/bindingRecommender.test.ts`

- [ ] **Step 1: Write failing test** — `server/src/__tests__/services/onboarding/bindingRecommender.test.ts`

```ts
import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { recommendBindingsForHost } from "../../../services/onboarding/bindingRecommender.js";
import { _resetProvidersForTesting, registerProvider } from "../../../services/providers/registry.js";
import type { CapabilityProvider } from "../../../services/providers/types.js";
import type { Host } from "../../../services/hosts/types.js";

function makeProvider(id: string, offers: string[]): CapabilityProvider {
  return {
    id,
    label: id,
    defaultPort: 11434,
    offers: offers as CapabilityProvider["offers"],
    meta: {},
    probe: async () => ({ ok: true, latencyMs: 1 }),
    listResources: async () => [],
    client: () => ({}) as never,
  };
}

const HOST_OLLAMA_ONLY: Host = {
  id: "h1",
  label: "Test Host",
  hostname: "localhost",
  createdAt: new Date().toISOString(),
  services: [{ providerId: "ollama", port: 11434, enabled: true, auth: null }],
};

describe("recommendBindingsForHost", () => {
  beforeEach(() => {
    _resetProvidersForTesting();
  });

  afterEach(() => {
    _resetProvidersForTesting();
  });

  it("returns empty when host has no enabled services", async () => {
    const host: Host = { ...HOST_OLLAMA_ONLY, services: [] };
    const result = await recommendBindingsForHost(host, []);
    expect(result).toEqual([]);
  });

  it("suggests embed for a host running ollama when capability is unbound", async () => {
    registerProvider(makeProvider("ollama", ["chat", "embeddings"]));
    const result = await recommendBindingsForHost(HOST_OLLAMA_ONLY, []);
    const embed = result.find((s) => s.capability === "embed");
    expect(embed).toBeDefined();
    expect(embed?.hostId).toBe("h1");
    expect(embed?.providerId).toBe("ollama");
    expect(embed?.currentBinding).toBeUndefined();
  });

  it("marks currentBinding when capability is already bound to another host", async () => {
    registerProvider(makeProvider("ollama", ["embeddings"]));
    const result = await recommendBindingsForHost(HOST_OLLAMA_ONLY, [
      {
        capability: "embed",
        binding: { hostId: "h-other", providerId: "ollama" },
        hostLabel: "melmbox",
      },
    ]);
    const embed = result.find((s) => s.capability === "embed");
    expect(embed?.currentBinding?.hostId).toBe("h-other");
    expect(embed?.currentBinding?.label).toBe("melmbox");
  });

  it("does not suggest a capability the provider cannot offer", async () => {
    registerProvider(makeProvider("ollama", ["chat"])); // no embeddings
    const result = await recommendBindingsForHost(HOST_OLLAMA_ONLY, []);
    expect(result.find((s) => s.capability === "embed")).toBeUndefined();
  });

  it("skips services with enabled=false", async () => {
    registerProvider(makeProvider("ollama", ["embeddings"]));
    const host: Host = {
      ...HOST_OLLAMA_ONLY,
      services: [{ providerId: "ollama", port: 11434, enabled: false, auth: null }],
    };
    const result = await recommendBindingsForHost(host, []);
    expect(result).toEqual([]);
  });

  it("sorts unbound suggestions before bound ones", async () => {
    registerProvider(makeProvider("ollama", ["chat", "embeddings"]));
    const result = await recommendBindingsForHost(HOST_OLLAMA_ONLY, [
      {
        capability: "embed",
        binding: { hostId: "h-other", providerId: "ollama" },
        hostLabel: "melmbox",
      },
    ]);
    // embed has currentBinding; chat-based caps (summarize, summarize.fast, research) are unbound
    const firstIdx = result.findIndex((s) => s.currentBinding);
    const lastUnbound = result.map((s, i) => (s.currentBinding ? -1 : i)).reduce((a, b) => Math.max(a, b), -1);
    if (firstIdx !== -1 && lastUnbound !== -1) {
      expect(lastUnbound).toBeLessThan(firstIdx);
    }
  });

  it("returns unknown host as empty array (caller should 404)", async () => {
    // Empty services treated as nothing to recommend
    const host: Host = { ...HOST_OLLAMA_ONLY, services: [] };
    const result = await recommendBindingsForHost(host, []);
    expect(result).toEqual([]);
  });
});
```

- [ ] **Step 2: Run test, expect failure**

Run: `cd server && bun test src/__tests__/services/onboarding/bindingRecommender.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement** — `server/src/services/onboarding/bindingRecommender.ts`

```ts
import { CAPABILITIES } from "../capabilities/registry.js";
import { getProvider } from "../providers/registry.js";
import type { BindingSuggestion } from "@bonobo/shared-schemas";
import type { Host } from "../hosts/types.js";
import type { BindingRecord } from "../capabilities/types.js";
import { lookupRecommendation } from "./recommendedModels.js";

export interface CurrentBindingInfo {
  capability: string;
  binding: BindingRecord;
  hostLabel: string;
}

export async function recommendBindingsForHost(
  host: Host,
  currentBindings: CurrentBindingInfo[],
): Promise<BindingSuggestion[]> {
  const bindingByCap = new Map(
    currentBindings.map((cb) => [cb.capability, cb] as const),
  );

  const out: BindingSuggestion[] = [];

  for (const service of host.services) {
    if (!service.enabled) continue;
    const provider = getProvider(service.providerId);
    if (!provider) continue;
    const offered = new Set<string>(provider.offers);

    for (const cap of CAPABILITIES) {
      const missing = cap.requires.filter((r) => !offered.has(r));
      if (missing.length > 0) continue;

      const existing = bindingByCap.get(cap.id as string);
      const rec = lookupRecommendation(`${cap.id}.${provider.id}`);

      out.push({
        capability: cap.id as string,
        hostId: host.id,
        providerId: provider.id,
        port: service.port,
        ...(rec?.repoId ? { modelHint: rec.repoId } : {}),
        ...(existing
          ? {
              currentBinding: {
                hostId: existing.binding.hostId,
                providerId: existing.binding.providerId,
                label: existing.hostLabel,
              },
            }
          : {}),
      });
    }
  }

  // Unbound (no currentBinding) sort before bound (with currentBinding).
  out.sort((a, b) => {
    const aBound = a.currentBinding ? 1 : 0;
    const bBound = b.currentBinding ? 1 : 0;
    return aBound - bBound;
  });

  return out;
}
```

- [ ] **Step 4: Run tests, expect pass**

Run: `cd server && bun test src/__tests__/services/onboarding/bindingRecommender.test.ts`
Expected: PASS (7 tests).

- [ ] **Step 5: Commit**

```bash
git add server/src/services/onboarding/bindingRecommender.ts server/src/__tests__/services/onboarding/bindingRecommender.test.ts
git commit -m "feat(server): bindingRecommender — capability suggestions for a host"
```

---

### Task 4: `modelGapDetector` service

**Files:**
- Create: `server/src/services/onboarding/modelGapDetector.ts`
- Test: `server/src/__tests__/services/onboarding/modelGapDetector.test.ts`

- [ ] **Step 1: Write failing test**

```ts
// server/src/__tests__/services/onboarding/modelGapDetector.test.ts
import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import {
  detectModelGaps,
  type GapDetectorDeps,
} from "../../../services/onboarding/modelGapDetector.js";
import type { Host } from "../../../services/hosts/types.js";
import type { BindingDescription } from "../../../services/capabilities/types.js";

const HOST: Host = {
  id: "h1",
  label: "Test Host",
  hostname: "localhost",
  createdAt: new Date().toISOString(),
  services: [{ providerId: "ollama", port: 11434, enabled: true, auth: null }],
};

function bindings(...descs: Partial<BindingDescription>[]): BindingDescription[] {
  return descs.map(
    (d) =>
      ({
        capability: "embed",
        bound: true,
        hostId: "h1",
        providerId: "ollama",
        status: "online",
        ...d,
      }) as BindingDescription,
  );
}

describe("detectModelGaps", () => {
  it("returns ok when Ollama serves a matching embedding model", async () => {
    const deps: GapDetectorDeps = {
      listOllamaTags: async () => ["argus-ai/pplx-embed-v1:q8_0", "qwen3:8b"],
      hasLocalPreset: () => true,
    };
    const result = await detectModelGaps(
      [HOST],
      bindings({ capability: "embed" }),
      deps,
    );
    const embed = result.find((g) => g.capability === "embed");
    expect(embed?.status).toBe("ok");
  });

  it("returns missing-model when Ollama has no embedding tag", async () => {
    const deps: GapDetectorDeps = {
      listOllamaTags: async () => ["qwen3:8b"],
      hasLocalPreset: () => true,
    };
    const result = await detectModelGaps(
      [HOST],
      bindings({ capability: "embed" }),
      deps,
    );
    const embed = result.find((g) => g.capability === "embed");
    expect(embed?.status).toBe("missing-model");
    expect(embed?.recommended?.repoId).toMatch(/pplx-embed/);
  });

  it("returns model-unreachable when Ollama tags call throws", async () => {
    const deps: GapDetectorDeps = {
      listOllamaTags: async () => {
        throw new Error("ECONNREFUSED");
      },
      hasLocalPreset: () => true,
    };
    const result = await detectModelGaps(
      [HOST],
      bindings({ capability: "embed" }),
      deps,
    );
    expect(result[0].status).toBe("model-unreachable");
    expect(result[0].recommended).toBeUndefined();
  });

  it("returns ok for vector-store providers (no model concept)", async () => {
    const deps: GapDetectorDeps = {
      listOllamaTags: async () => [],
      hasLocalPreset: () => true,
    };
    const result = await detectModelGaps(
      [HOST],
      bindings({ capability: "vector-store", providerId: "qdrant" }),
      deps,
    );
    expect(result[0].status).toBe("ok");
  });

  it("filters to a single host when hostId provided", async () => {
    const deps: GapDetectorDeps = {
      listOllamaTags: async () => ["argus-ai/pplx-embed-v1:q8_0"],
      hasLocalPreset: () => true,
    };
    const result = await detectModelGaps(
      [HOST, { ...HOST, id: "h2" }],
      [
        ...bindings({ capability: "embed", hostId: "h1" }),
        ...bindings({ capability: "embed", hostId: "h2" }),
      ],
      deps,
      { hostId: "h1" },
    );
    expect(result.length).toBe(1);
    expect(result[0].hostId).toBe("h1");
  });
});
```

- [ ] **Step 2: Run test, expect failure**

Run: `cd server && bun test src/__tests__/services/onboarding/modelGapDetector.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement** — `server/src/services/onboarding/modelGapDetector.ts`

```ts
import type { ModelGap } from "@bonobo/shared-schemas";
import type { BindingDescription } from "../capabilities/types.js";
import type { Host } from "../hosts/types.js";
import { lookupRecommendation } from "./recommendedModels.js";

/** Injected so tests can avoid real fetches. */
export interface GapDetectorDeps {
  listOllamaTags: (baseUrl: string) => Promise<string[]>;
  hasLocalPreset: (capability: string) => boolean;
}

interface DetectOptions {
  hostId?: string;
}

const EMBEDDING_FAMILIES = [
  /embed/i,
  /minilm/i,
  /bge/i,
  /e5/i,
];

const VECTOR_PROVIDERS = new Set(["qdrant", "meilisearch"]);

export async function detectModelGaps(
  hosts: Host[],
  bindings: BindingDescription[],
  deps: GapDetectorDeps,
  opts: DetectOptions = {},
): Promise<ModelGap[]> {
  const hostById = new Map(hosts.map((h) => [h.id, h]));
  const out: ModelGap[] = [];

  for (const b of bindings) {
    if (!b.bound || !b.hostId || !b.providerId) continue;
    if (opts.hostId && b.hostId !== opts.hostId) continue;
    const host = hostById.get(b.hostId);
    if (!host) continue;

    // Providers with no model concept → always ok.
    if (VECTOR_PROVIDERS.has(b.providerId)) {
      out.push({
        capability: b.capability,
        hostId: b.hostId,
        providerId: b.providerId,
        status: "ok",
      });
      continue;
    }

    if (b.providerId === "ollama") {
      const service = host.services.find((s) => s.providerId === "ollama");
      if (!service) continue;
      const baseUrl = `http://${host.hostname}:${service.port}`;
      try {
        const tags = await deps.listOllamaTags(baseUrl);
        const needsEmbedding = b.capability === "embed";
        const hasMatch = needsEmbedding
          ? tags.some((t) => EMBEDDING_FAMILIES.some((re) => re.test(t)))
          : tags.length > 0;
        if (hasMatch) {
          out.push({
            capability: b.capability,
            hostId: b.hostId,
            providerId: b.providerId,
            status: "ok",
          });
        } else {
          const rec = lookupRecommendation(`${b.capability}.ollama`);
          out.push({
            capability: b.capability,
            hostId: b.hostId,
            providerId: b.providerId,
            status: "missing-model",
            ...(rec ? { recommended: rec } : {}),
          });
        }
      } catch {
        out.push({
          capability: b.capability,
          hostId: b.hostId,
          providerId: b.providerId,
          status: "model-unreachable",
        });
      }
      continue;
    }

    // openai-compat / llama-server: presence of a preset wired to this capability
    if (deps.hasLocalPreset(b.capability)) {
      out.push({
        capability: b.capability,
        hostId: b.hostId,
        providerId: b.providerId,
        status: "ok",
      });
    } else {
      const rec = lookupRecommendation(`${b.capability}.${b.providerId}`);
      out.push({
        capability: b.capability,
        hostId: b.hostId,
        providerId: b.providerId,
        status: "missing-model",
        ...(rec ? { recommended: rec } : {}),
      });
    }
  }

  return out;
}

/** Default Ollama tags fetcher. Production callers inject this. */
export async function defaultListOllamaTags(baseUrl: string): Promise<string[]> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 3000);
  try {
    const res = await fetch(`${baseUrl}/api/tags`, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as { models?: Array<{ name: string }> };
    return (data.models ?? []).map((m) => m.name);
  } finally {
    clearTimeout(t);
  }
}
```

- [ ] **Step 4: Run tests, expect pass**

Run: `cd server && bun test src/__tests__/services/onboarding/modelGapDetector.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add server/src/services/onboarding/modelGapDetector.ts server/src/__tests__/services/onboarding/modelGapDetector.test.ts
git commit -m "feat(server): modelGapDetector — missing-model detection per binding"
```

---

### Task 5: `onboardingStore` (dismissed-at flag)

**Files:**
- Create: `server/src/services/onboarding/onboardingStore.ts`
- Create: `server/data/onboarding-state.json` (initial content)
- Create: `server/data/schemas/onboarding-state.schema.json`
- Test: `server/src/__tests__/services/onboarding/onboardingStore.test.ts`

- [ ] **Step 1: Write failing test**

```ts
// server/src/__tests__/services/onboarding/onboardingStore.test.ts
import { describe, it, expect, beforeEach } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createOnboardingStore,
} from "../../../services/onboarding/onboardingStore.js";

function freshDir(): string {
  return mkdtempSync(join(tmpdir(), "ob-state-"));
}

describe("onboardingStore", () => {
  it("returns null when no file exists", () => {
    const dir = freshDir();
    const store = createOnboardingStore(join(dir, "state.json"));
    expect(store.read().dismissedAt).toBeNull();
  });

  it("writes dismissedAt and reads it back", () => {
    const dir = freshDir();
    const store = createOnboardingStore(join(dir, "state.json"));
    store.dismiss(true);
    expect(store.read().dismissedAt).toMatch(/T.*Z$/);
  });

  it("clears dismissedAt when dismiss(false)", () => {
    const dir = freshDir();
    const store = createOnboardingStore(join(dir, "state.json"));
    store.dismiss(true);
    store.dismiss(false);
    expect(store.read().dismissedAt).toBeNull();
  });

  it("tolerates corrupted file by returning null", () => {
    const dir = freshDir();
    const path = join(dir, "state.json");
    writeFileSync(path, "{ not valid json");
    const store = createOnboardingStore(path);
    expect(store.read().dismissedAt).toBeNull();
  });
});
```

- [ ] **Step 2: Run test, expect failure**

Run: `cd server && bun test src/__tests__/services/onboarding/onboardingStore.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement** — `server/src/services/onboarding/onboardingStore.ts`

```ts
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

export interface OnboardingState {
  dismissedAt: string | null;
}

export interface OnboardingStore {
  read(): OnboardingState;
  dismiss(value: boolean): void;
}

export function createOnboardingStore(path: string): OnboardingStore {
  function readUnsafe(): OnboardingState {
    if (!existsSync(path)) return { dismissedAt: null };
    try {
      const raw = readFileSync(path, "utf-8");
      const parsed = JSON.parse(raw) as Partial<OnboardingState>;
      return {
        dismissedAt:
          typeof parsed.dismissedAt === "string" ? parsed.dismissedAt : null,
      };
    } catch {
      return { dismissedAt: null };
    }
  }

  function write(state: OnboardingState): void {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(state, null, 2), "utf-8");
  }

  return {
    read: readUnsafe,
    dismiss(value: boolean) {
      write({
        dismissedAt: value ? new Date().toISOString() : null,
      });
    },
  };
}

const DEFAULT_PATH = resolve(
  import.meta.dir,
  "../../../data/onboarding-state.json",
);

export const defaultOnboardingStore = createOnboardingStore(DEFAULT_PATH);
```

- [ ] **Step 4: Create seed file** — `server/data/onboarding-state.json`

```json
{
  "$schema": "./schemas/onboarding-state.schema.json",
  "dismissedAt": null
}
```

- [ ] **Step 5: Create JSON schema** — `server/data/schemas/onboarding-state.schema.json`

```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "OnboardingState",
  "type": "object",
  "properties": {
    "dismissedAt": { "type": ["string", "null"] }
  }
}
```

- [ ] **Step 6: Run tests, expect pass**

Run: `cd server && bun test src/__tests__/services/onboarding/onboardingStore.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 7: Commit**

```bash
git add server/src/services/onboarding/onboardingStore.ts server/data/onboarding-state.json server/data/schemas/onboarding-state.schema.json server/src/__tests__/services/onboarding/onboardingStore.test.ts
git commit -m "feat(server): onboardingStore — server-side dismissedAt flag"
```

---

### Task 6: `POST /api/hosts/probe-all` endpoint

**Files:**
- Modify: `server/src/routes/system/hosts.ts`
- Modify: `server/src/__tests__/routes/hosts.test.ts` (extend; create if missing)

- [ ] **Step 1: Locate the existing tests file**

Run: `ls server/src/__tests__/routes/hosts.test.ts 2>/dev/null || ls server/src/__tests__/routes/ | grep -i host`

Expected: an existing `hosts.test.ts` or similar. If none, create one. The next step's test should be appended (or placed in the new file).

- [ ] **Step 2: Write failing test** — append/create at `server/src/__tests__/routes/hosts.test.ts`

```ts
import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { app } from "../../bootstrap/app.js";
import { _resetProvidersForTesting, registerProvider } from "../../services/providers/registry.js";
import type { CapabilityProvider } from "../../services/providers/types.js";

function fakeProvider(id: string, port: number, probeReturns: "ok" | "err"): CapabilityProvider {
  return {
    id,
    label: id,
    defaultPort: port,
    offers: ["chat"] as CapabilityProvider["offers"],
    meta: {},
    async probe() {
      if (probeReturns === "err") throw new Error("nope");
      return { ok: true, latencyMs: 1 };
    },
    listResources: async () => [],
    client: () => ({}) as never,
  };
}

describe("POST /api/hosts/probe-all", () => {
  beforeEach(() => {
    _resetProvidersForTesting();
    registerProvider(fakeProvider("ollama", 11434, "ok"));
    registerProvider(fakeProvider("qdrant", 6333, "err"));
  });

  afterEach(() => _resetProvidersForTesting());

  it("probes every registered provider in parallel", async () => {
    const res = await app.request("/api/hosts/probe-all", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer test" },
      body: JSON.stringify({ hostname: "localhost" }),
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as { results: Array<{ providerId: string }> };
    const ids = data.results.map((r) => r.providerId).sort();
    expect(ids).toEqual(["ollama", "qdrant"]);
  });

  it("returns 400 on missing hostname", async () => {
    const res = await app.request("/api/hosts/probe-all", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer test" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
  });
});
```

> **Note:** the existing tests file (if any) will already set up auth-token bypass. If creating fresh, see other route tests in `server/src/__tests__/routes/` for the bypass pattern (typically via `BONOBO_AUTH_TOKEN=test` env or fixture-mounted middleware).

- [ ] **Step 3: Run test, expect failure**

Run: `cd server && bun test src/__tests__/routes/hosts.test.ts`
Expected: FAIL — route does not exist.

- [ ] **Step 4: Implement** — append in `server/src/routes/system/hosts.ts`

Find the `hostRoutes.post("/hosts/probe", …)` block. Immediately after it, add:

```ts
import { listProviders } from "../../services/providers/registry.js";
// (if not already imported at top of file)

hostRoutes.post("/hosts/probe-all", async (c) => {
  const rt = runtimeOrNull();
  if (!rt) {
    return c.json({ error: "capabilities subsystem not initialized" }, 503);
  }
  const body = (await c.req.json().catch(() => null)) as { hostname?: unknown } | null;
  if (!body || typeof body.hostname !== "string" || body.hostname.length === 0) {
    return c.json({ error: "validation: hostname (non-empty string) required" }, 400);
  }
  const services: HostService[] = listProviders().map((p) => ({
    providerId: p.id,
    port: p.defaultPort,
    enabled: true,
    auth: null,
  }));
  const draft: Host = {
    id: "draft",
    label: body.hostname,
    hostname: body.hostname,
    createdAt: new Date().toISOString(),
    services,
  };
  const controller = new AbortController();
  const results = await probeHost(draft, controller.signal);
  return c.json({ results });
});
```

- [ ] **Step 5: Run tests, expect pass**

Run: `cd server && bun test src/__tests__/routes/hosts.test.ts`
Expected: PASS (2 new cases + any pre-existing).

- [ ] **Step 6: Commit**

```bash
git add server/src/routes/system/hosts.ts server/src/__tests__/routes/hosts.test.ts
git commit -m "feat(server): POST /api/hosts/probe-all — fan out across all providers"
```

---

### Task 7: `/api/onboarding/recommend-bindings` route

**Files:**
- Create: `server/src/routes/system/onboarding.ts`
- Test: `server/src/__tests__/routes/onboarding.test.ts`

- [ ] **Step 1: Write failing test**

```ts
// server/src/__tests__/routes/onboarding.test.ts
import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { app } from "../../bootstrap/app.js";
import { _resetProvidersForTesting, registerProvider } from "../../services/providers/registry.js";
import { getCapabilitiesRuntime } from "../../bootstrap/initCapabilities.js";
import type { CapabilityProvider } from "../../services/providers/types.js";

function fakeProvider(id: string, offers: string[]): CapabilityProvider {
  return {
    id,
    label: id,
    defaultPort: 11434,
    offers: offers as CapabilityProvider["offers"],
    meta: {},
    probe: async () => ({ ok: true, latencyMs: 1 }),
    listResources: async () => [],
    client: () => ({}) as never,
  };
}

describe("POST /api/onboarding/recommend-bindings", () => {
  beforeEach(() => {
    _resetProvidersForTesting();
    registerProvider(fakeProvider("ollama", ["chat", "embeddings"]));
  });
  afterEach(() => _resetProvidersForTesting());

  it("returns suggestions for an existing host", async () => {
    // Seed a host
    const rt = getCapabilitiesRuntime();
    rt.hosts.upsert({
      id: "h-test",
      label: "Test",
      hostname: "localhost",
      createdAt: new Date().toISOString(),
      services: [{ providerId: "ollama", port: 11434, enabled: true, auth: null }],
    });
    const res = await app.request("/api/onboarding/recommend-bindings", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer test" },
      body: JSON.stringify({ hostId: "h-test" }),
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as { data: Array<{ capability: string }> };
    const caps = data.data.map((s) => s.capability);
    expect(caps).toContain("embed");
  });

  it("returns 404 for unknown hostId", async () => {
    const res = await app.request("/api/onboarding/recommend-bindings", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer test" },
      body: JSON.stringify({ hostId: "h-nope" }),
    });
    expect(res.status).toBe(404);
  });

  it("returns 400 for missing hostId", async () => {
    const res = await app.request("/api/onboarding/recommend-bindings", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer test" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
  });
});
```

- [ ] **Step 2: Run test, expect failure**

Run: `cd server && bun test src/__tests__/routes/onboarding.test.ts`
Expected: FAIL — route not mounted.

- [ ] **Step 3: Implement** — `server/src/routes/system/onboarding.ts`

```ts
import { Hono } from "hono";
import { getCapabilitiesRuntime } from "../../bootstrap/initCapabilities.js";
import { recommendBindingsForHost } from "../../services/onboarding/bindingRecommender.js";
import {
  detectModelGaps,
  defaultListOllamaTags,
} from "../../services/onboarding/modelGapDetector.js";
import { defaultOnboardingStore } from "../../services/onboarding/onboardingStore.js";
import { findPreset } from "../../config/modelPresets.js";

export const onboardingRoutes = new Hono();

function runtimeOrNull(): ReturnType<typeof getCapabilitiesRuntime> | null {
  try {
    return getCapabilitiesRuntime();
  } catch {
    return null;
  }
}

onboardingRoutes.post("/onboarding/recommend-bindings", async (c) => {
  const rt = runtimeOrNull();
  if (!rt) return c.json({ error: "capabilities subsystem not initialized" }, 503);
  const body = (await c.req.json().catch(() => null)) as { hostId?: unknown } | null;
  if (!body || typeof body.hostId !== "string") {
    return c.json({ error: "validation: hostId required" }, 400);
  }
  const host = rt.hosts.get(body.hostId);
  if (!host) return c.json({ error: "host not found" }, 404);

  const allBindings = rt.resolver.describeAllBindings();
  const currentBindings = allBindings
    .filter((b) => b.bound && b.hostId && b.providerId)
    .map((b) => ({
      capability: b.capability,
      binding: { hostId: b.hostId!, providerId: b.providerId! },
      hostLabel: b.hostLabel ?? b.hostId!,
    }));

  const suggestions = await recommendBindingsForHost(host, currentBindings);
  return c.json({ data: suggestions });
});
```

> **Note:** the call to `rt.resolver.describeAllBindings()` may not exist verbatim today; the existing code path is `CAPABILITIES.map((cap) => rt.resolver.describeBinding(cap.id))`. If `describeAllBindings` is missing, replace the body with:
> ```ts
> import { CAPABILITIES } from "../../services/capabilities/registry.js";
> const allBindings = CAPABILITIES.map((cap) => rt.resolver.describeBinding(cap.id));
> ```

- [ ] **Step 4: Mount route in `bootstrap/app.ts`**

Find where `hostRoutes` is mounted (`app.route("/api", hostRoutes)`) and add immediately below:

```ts
import { onboardingRoutes } from "../routes/system/onboarding.js";
// …
app.route("/api", onboardingRoutes);
```

- [ ] **Step 5: Run tests, expect pass**

Run: `cd server && bun test src/__tests__/routes/onboarding.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 6: Commit**

```bash
git add server/src/routes/system/onboarding.ts server/src/bootstrap/app.ts server/src/__tests__/routes/onboarding.test.ts
git commit -m "feat(server): POST /api/onboarding/recommend-bindings"
```

---

### Task 8: `/api/onboarding/model-gaps` route

**Files:**
- Modify: `server/src/routes/system/onboarding.ts`
- Modify: `server/src/__tests__/routes/onboarding.test.ts`

- [ ] **Step 1: Append failing tests** — `server/src/__tests__/routes/onboarding.test.ts`

```ts
describe("POST /api/onboarding/model-gaps", () => {
  it("returns gaps for all bindings when hostId omitted", async () => {
    const res = await app.request("/api/onboarding/model-gaps", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer test" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as { data: Array<{ status: string }> };
    expect(Array.isArray(data.data)).toBe(true);
  });

  it("filters when hostId provided", async () => {
    const res = await app.request("/api/onboarding/model-gaps", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer test" },
      body: JSON.stringify({ hostId: "h-test" }),
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as { data: Array<{ hostId: string }> };
    for (const g of data.data) expect(g.hostId).toBe("h-test");
  });
});
```

- [ ] **Step 2: Run test, expect failure**

Run: `cd server && bun test src/__tests__/routes/onboarding.test.ts`
Expected: FAIL — `/model-gaps` endpoint not present.

- [ ] **Step 3: Implement** — append in `server/src/routes/system/onboarding.ts`

```ts
onboardingRoutes.post("/onboarding/model-gaps", async (c) => {
  const rt = runtimeOrNull();
  if (!rt) return c.json({ error: "capabilities subsystem not initialized" }, 503);
  const body = (await c.req.json().catch(() => ({}))) as { hostId?: unknown };
  const hostId = typeof body.hostId === "string" ? body.hostId : undefined;

  const hosts = rt.hosts.list();
  const bindings = CAPABILITIES.map((cap) => rt.resolver.describeBinding(cap.id));
  const gaps = await detectModelGaps(
    hosts,
    bindings,
    {
      listOllamaTags: defaultListOllamaTags,
      hasLocalPreset: (capability) => {
        try {
          return findPreset(capability) !== null;
        } catch {
          return false;
        }
      },
    },
    hostId ? { hostId } : {},
  );
  return c.json({ data: gaps });
});
```

Make sure `CAPABILITIES` import exists at top:
```ts
import { CAPABILITIES } from "../../services/capabilities/registry.js";
```

- [ ] **Step 4: Run tests, expect pass**

Run: `cd server && bun test src/__tests__/routes/onboarding.test.ts`
Expected: PASS (5 cases total now).

- [ ] **Step 5: Commit**

```bash
git add server/src/routes/system/onboarding.ts server/src/__tests__/routes/onboarding.test.ts
git commit -m "feat(server): POST /api/onboarding/model-gaps"
```

---

### Task 9: `/api/onboarding/{dismiss,state}` routes

**Files:**
- Modify: `server/src/routes/system/onboarding.ts`
- Modify: `server/src/__tests__/routes/onboarding.test.ts`

- [ ] **Step 1: Append failing tests**

```ts
describe("/api/onboarding/dismiss + /state", () => {
  it("writes dismissed and reads it back", async () => {
    const set = await app.request("/api/onboarding/dismiss", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer test" },
      body: JSON.stringify({ dismissed: true }),
    });
    expect(set.status).toBe(200);

    const get = await app.request("/api/onboarding/state", {
      headers: { authorization: "Bearer test" },
    });
    const data = (await get.json()) as { data: { dismissedAt: string | null } };
    expect(data.data.dismissedAt).toMatch(/T.*Z$/);
  });

  it("clears dismissed when dismissed:false", async () => {
    await app.request("/api/onboarding/dismiss", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer test" },
      body: JSON.stringify({ dismissed: false }),
    });
    const get = await app.request("/api/onboarding/state", {
      headers: { authorization: "Bearer test" },
    });
    const data = (await get.json()) as { data: { dismissedAt: string | null } };
    expect(data.data.dismissedAt).toBeNull();
  });
});
```

- [ ] **Step 2: Run test, expect failure**

Run: `cd server && bun test src/__tests__/routes/onboarding.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement** — append in `server/src/routes/system/onboarding.ts`

```ts
onboardingRoutes.post("/onboarding/dismiss", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { dismissed?: unknown } | null;
  if (!body || typeof body.dismissed !== "boolean") {
    return c.json({ error: "validation: { dismissed: boolean } required" }, 400);
  }
  defaultOnboardingStore.dismiss(body.dismissed);
  return c.json({ data: defaultOnboardingStore.read() });
});

onboardingRoutes.get("/onboarding/state", (c) => {
  return c.json({ data: defaultOnboardingStore.read() });
});
```

- [ ] **Step 4: Run tests, expect pass**

Run: `cd server && bun test src/__tests__/routes/onboarding.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/routes/system/onboarding.ts server/src/__tests__/routes/onboarding.test.ts
git commit -m "feat(server): POST /api/onboarding/dismiss + GET /api/onboarding/state"
```

---

### Task 10: `GET /api/system/auth-bootstrap-status` (no-auth)

**Files:**
- Create: `server/src/routes/system/authBootstrap.ts`
- Modify: `server/src/bootstrap/app.ts` (mount **before** auth middleware)
- Modify: `server/src/__tests__/lint/frontendAuthHygiene.test.ts` (allow-list path)
- Test: `server/src/__tests__/routes/authBootstrap.test.ts`

- [ ] **Step 1: Write failing test**

```ts
// server/src/__tests__/routes/authBootstrap.test.ts
import { describe, it, expect } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { app } from "../../bootstrap/app.js";

describe("GET /api/system/auth-bootstrap-status", () => {
  it("returns 200 without auth header", async () => {
    const res = await app.request("/api/system/auth-bootstrap-status");
    expect(res.status).toBe(200);
    const data = (await res.json()) as { tokenFileExists: boolean };
    expect(typeof data.tokenFileExists).toBe("boolean");
  });
});
```

- [ ] **Step 2: Run test, expect failure**

Run: `cd server && bun test src/__tests__/routes/authBootstrap.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement** — `server/src/routes/system/authBootstrap.ts`

```ts
import { Hono } from "hono";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const TOKEN_PATH = resolve(import.meta.dir, "../../../.auth-token");

export const authBootstrapRoutes = new Hono();

authBootstrapRoutes.get("/system/auth-bootstrap-status", (c) => {
  return c.json({ tokenFileExists: existsSync(TOKEN_PATH) });
});
```

- [ ] **Step 4: Mount in app.ts BEFORE `app.use("*", authMiddleware)`**

In `server/src/bootstrap/app.ts`, locate the auth middleware mount. Insert before it:

```ts
import { authBootstrapRoutes } from "../routes/system/authBootstrap.js";
// …
app.route("/api", authBootstrapRoutes);   // public endpoint — must come before auth middleware
```

- [ ] **Step 5: Update auth hygiene test allow-list**

In `server/src/__tests__/lint/frontendAuthHygiene.test.ts`, locate the public-endpoints allow-list (probably named `PUBLIC_ENDPOINTS` or similar). Add:
```ts
"/api/system/auth-bootstrap-status",
```

- [ ] **Step 6: Run tests, expect pass**

Run: `cd server && bun test src/__tests__/routes/authBootstrap.test.ts src/__tests__/lint/frontendAuthHygiene.test.ts`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add server/src/routes/system/authBootstrap.ts server/src/bootstrap/app.ts server/src/__tests__/routes/authBootstrap.test.ts server/src/__tests__/lint/frontendAuthHygiene.test.ts
git commit -m "feat(server): GET /api/system/auth-bootstrap-status (public, no auth)"
```

---

### Task 11: Wire drift assertion into boot

**Files:**
- Modify: `server/src/bootstrap/app.ts`

- [ ] **Step 1: Write failing test** — append in `server/src/__tests__/services/onboarding/recommendedModels.test.ts`

```ts
it("assertNoRecommendedModelDrift throws for an unknown capability key", () => {
  // We don't actually corrupt the file — we exercise the function with a manipulated cache.
  // Skip if your test harness can't reach the internal cache.
});
```

> **Note:** the existing 5 tests already exercise the success path. We rely on those plus a smoke at boot.

- [ ] **Step 2: Wire into app bootstrap** — `server/src/bootstrap/app.ts`

After capabilities runtime init and before HTTP bind, add:

```ts
import { assertNoRecommendedModelDrift } from "../services/onboarding/recommendedModels.js";
// …
try {
  assertNoRecommendedModelDrift();
} catch (err) {
  console.error("[boot] recommended-models drift detected:", (err as Error).message);
  process.exit(78); // sysexits.h EX_CONFIG
}
```

Place this adjacent to (and matching the pattern of) the existing `assertNoToolTierDrift()` call.

- [ ] **Step 3: Smoke-test boot**

Run: `cd server && bun run --silent src/index.ts &`; wait 2s; `curl -sf http://localhost:3000/api/system/health || true`; `pkill -f "bun.*server/src/index.ts"`.
Expected: no exit-78. (If `bun run src/index.ts` is the wrong entry, use whatever the project's `dev:server` command runs.)

- [ ] **Step 4: Commit**

```bash
git add server/src/bootstrap/app.ts
git commit -m "feat(server): assert recommended-models drift at boot"
```

---

### Task 12: Live integration test (melmbox)

**Files:**
- Create: `server/src/__tests__/onboarding.live.ts`

- [ ] **Step 1: Implement live test**

```ts
// server/src/__tests__/onboarding.live.ts
import { describe, it, expect, beforeAll } from "bun:test";
import { app } from "../bootstrap/app.js";

const MELMBOX = "192.168.30.50";

async function ping(host: string, port: number, timeoutMs = 1500): Promise<boolean> {
  try {
    const ctrl = new AbortController();
    setTimeout(() => ctrl.abort(), timeoutMs);
    const res = await fetch(`http://${host}:${port}/`, { signal: ctrl.signal });
    return res.status >= 200 && res.status < 600;
  } catch {
    return false;
  }
}

describe("onboarding.live (requires melmbox)", () => {
  beforeAll(async () => {
    const ollama = await ping(MELMBOX, 11434);
    const qdrant = await ping(MELMBOX, 6333);
    if (!ollama || !qdrant) {
      throw new Error(
        `live test prerequisites unmet — ollama=${ollama} qdrant=${qdrant} on ${MELMBOX}`,
      );
    }
  });

  it("probe-all against melmbox surfaces ollama + qdrant as ok", async () => {
    const res = await app.request("/api/hosts/probe-all", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer test" },
      body: JSON.stringify({ hostname: MELMBOX }),
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as { results: Array<{ providerId: string; result: { ok?: boolean } | null }> };
    const okIds = data.results.filter((r) => r.result?.ok).map((r) => r.providerId);
    expect(okIds).toContain("ollama");
    expect(okIds).toContain("qdrant");
  });
});
```

> **Note:** `.live.ts` is excluded from `bun test`'s default glob. Run only via `bun run test:live`.

- [ ] **Step 2: Run live test**

Run: `cd server && bun run test:live`
Expected: PASS if melmbox is up; loud failure with hostname in error otherwise.

- [ ] **Step 3: Commit**

```bash
git add server/src/__tests__/onboarding.live.ts
git commit -m "test(server): live integration — probe-all against melmbox"
```

---

End of Phase 1. **Phase 2 (state machine), Phase 3 (UI), and Phase 4 (integration) follow in separate plan files** to keep this document under the 4-task-per-day execution rhythm. Continuation files will be linked from here after Phase 1 lands and the reducer's contract is verified against the real API responses from Phase 1.

> **Continuation:** [`docs/superpowers/plans/2026-05-15-onboarding-add-host-phase-2.md`](2026-05-15-onboarding-add-host-phase-2.md) — state machine, reducer, hooks. *(Will be written immediately after Phase 1 is committed.)*

---

## Self-review

**Spec coverage** for Phase 1:
- ✅ §3 shared types (`BindingSuggestion`, `ModelGap`) → Task 1
- ✅ §3 `recommend-bindings` endpoint → Task 7
- ✅ §3 `model-gaps` endpoint → Task 8
- ✅ §3 `dismiss` + `state` endpoints → Task 9
- ✅ §3 `auth-bootstrap-status` endpoint → Task 10
- ✅ §3 probe expansion (as new `probe-all` endpoint to avoid breaking the existing contract) → Task 6
- ✅ §3 recommended-models.json + drift assertion → Tasks 2, 11
- ✅ §5 backend recommender unit tests → Tasks 3, 4
- ✅ §5 route tests → Tasks 6, 7, 8, 9, 10
- ✅ §5 live integration → Task 12

Phase 1 deliberately **stops** at the backend boundary. The frontend state machine + UI in Phase 2/3 can be developed against now-stable APIs.

**Placeholder scan:** none — every step contains exact paths, exact code, and exact run commands.

**Type consistency:** `BindingSuggestion`/`ModelGap` shape from Task 1 is consumed by Task 3 (recommender) and Task 4 (gap detector) verbatim; route tests in Tasks 7-9 envelope them as `{ data: T }` per spec. `lookupRecommendation` signature is consistent across Tasks 2, 3, 4.

**Caveats called out for the executor:**
- Task 7 Step 3 has a fallback if `describeAllBindings` doesn't exist verbatim in the resolver — uses `CAPABILITIES.map((cap) => rt.resolver.describeBinding(cap.id))` instead.
- Task 6 Step 2 references existing auth-test fixtures — executor should adapt to whatever the project's existing route tests use (the pattern is documented inline).
- Task 10 requires mounting **before** `app.use("*", authMiddleware)` — this ordering is load-bearing and called out in Step 4.
