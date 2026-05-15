# Onboarding + Add-Host Unified Flow — Design

**Date:** 2026-05-15
**Status:** Spec — pending user review, then implementation plan
**Owner:** Ilya
**Supersedes:** today's `<AddHostWizard>` (3-step probe wizard) and the implicit "no onboarding" first-run experience

---

## Problem

The current first-run experience is a chat surface with no model bound, an `AuthRequiredBanner` if the token is missing, and no guidance toward setup. The add-host flow (`src/components/settings/hosts/AddHostWizard.tsx`) is a 3-step wizard that probes 2 hardcoded ports (`ollama:11434`, `openai-compat:443`), then punts capability binding to a separate Settings tab. Embeddings configuration is invisible — users must hand-edit `server/data/knowledge-config.json`. Model installation is gated behind the Models page even when a freshly-added host needs an embedding model to be useful.

**Net result:** new users land in a non-working app with no actionable next step.

## Goals

1. A first-run experience that guides users from zero to a working chat with as little friction as possible.
2. An add-host flow that goes beyond "the host exists" — auto-suggesting capability bindings and surfacing missing models.
3. The same underlying state machine and step components power both, so behavior stays consistent.
4. The flow is **never** a hard block. Every step has Skip; the user can always exit.

## Non-goals

- Cloud-provider onboarding (Synthetic / Anthropic / DeepInfra / MiniMax). The welcome screen deep-links to today's Settings → Remote Models tab.
- Multi-host bulk import from another bonobo install.
- Auto-fetching the auth token via a same-origin handshake. Token is pasted manually.
- A "redo onboarding" button. Users who dismiss can re-trigger the same flow via the add-host modal.

---

## Architecture

### State machine

A single `useOnboardingMachine()` hook owns the flow. State is a discriminated union; reducer dispatches typed actions. State persists to `localStorage` under `bonobo.onboarding.v1` so a refresh mid-flow resumes where left off.

```ts
// src/components/onboarding/machine.ts
type OnboardingMode = "first-run" | "add-host";

type Step =
  | { kind: "auth" }                                   // first-run only, if no token
  | { kind: "welcome" }                                // first-run only
  | { kind: "identity"; draft: { label: string; hostname: string } }
  | { kind: "discover"; hostname: string; probing: boolean;
      results: ServiceProbeResult[];
      enabledKeys: Set<string> }                       // "providerId:port"
  | { kind: "bind"; hostId: string;
      suggestions: BindingSuggestion[];
      accepted: Set<string> }                          // "capability:hostId:providerId:port"
  | { kind: "models"; gaps: ModelGap[];
      installRunIds: Record<string, string>;            // gapKey → runId
      hiddenGapKeys: Set<string> }                      // session-only Skip-this
  | { kind: "done"; hostId: string; bindingsCount: number };

interface ProbeCacheEntry {
  hostname: string;
  results: ServiceProbeResult[];
  fetchedAt: number;
  requestId: string;
}

interface OnboardingState {
  mode: OnboardingMode;
  step: Step;
  history: Step[];
  cachedProbes: Record<string, ProbeCacheEntry>;       // hostname → cached probe
  dismissed: boolean;
}
```

`cachedProbes` is filled by background probes (e.g. localhost probe fired on `welcome` mount) and consumed by `ENTER_STEP({ kind: "discover" })` when the target hostname matches and the cache entry is <60s old. Entries older than 60s are ignored and the discover step re-probes.

**Actions:** `ENTER_STEP`, `BACK`, `SKIP`, `DISMISS`, `PROBE_COMPLETE`, `TOGGLE_SERVICE`, `HOST_COMMITTED`, `SUGGESTIONS_LOADED`, `TOGGLE_SUGGESTION`, `BINDINGS_COMMITTED`, `GAPS_LOADED`, `INSTALL_STARTED`, `HIDE_GAP`, `RESET_TO_IDENTITY`.

**`SKIP` vs `DISMISS`:**
- `SKIP` = advance without committing this step's intent. Per-step behavior:

  | Current step | `SKIP` advances to | Side effects |
  |---|---|---|
  | `auth` | n/a — chrome shows **Close** instead of Skip; Close dispatches `DISMISS` | — |
  | `welcome` | n/a — chrome hides Skip on welcome (the 4th card is "Skip — set up later", which dispatches `DISMISS`) | — |
  | `identity` | `done` (mode=add-host) / `welcome` (mode=first-run, via `BACK`) | No host created |
  | `discover` | `done` | Host already committed via Next; Skip just abandons binding/models for this host |
  | `bind` | `models` | No bindings made; suggestions discarded |
  | `models` | `done` | In-flight installs continue; no new ones started |
  | `done` | Skip hidden | — |

- `DISMISS` = exit the entire flow. Writes `dismissed = true` to localStorage + server. Reachable from chrome's persistent **Close** affordance (X icon, top-right of `<OnboardingFlow>`) and from `WelcomeStep`'s "Skip — set up later" card. Distinct from `SKIP`: the chrome shows BOTH (Skip mid-flow, Close to exit) except where noted in the table.

### Two mount points

```
src/components/onboarding/
├── machine.ts                  # reducer + types + persist
├── useOnboardingMachine.ts     # hook wrapping the reducer + localStorage
├── OnboardingFlow.tsx          # step renderer (shared)
├── steps/
│   ├── AuthStep.tsx
│   ├── WelcomeStep.tsx
│   ├── IdentityStep.tsx
│   ├── DiscoverStep.tsx        # replaces today's Probe & Pick
│   ├── BindStep.tsx            # NEW — capability suggestion list
│   ├── ModelsStep.tsx          # NEW — gap detection + install
│   └── DoneStep.tsx
├── FirstRunOverlay.tsx         # mounts <OnboardingFlow mode="first-run">
└── AddHostModal.tsx            # mounts <OnboardingFlow mode="add-host">, replaces today's AddHostWizard
```

- `<FirstRunOverlay>` rendered from `AppLayout` (or `BootstrapEffects` sibling) when `(hosts.length === 0 && !loading && !dismissed) || !authToken`. Full-screen, no chat surface visible.
- `<AddHostModal>` rendered from `HostsPanel` (replacing today's `<AddHostWizard>` import). Renders the same `<OnboardingFlow>` but starts at `step.kind === "identity"`.

### Initial step selection

```ts
function initialStep(mode: OnboardingMode, hasAuthToken: boolean): Step {
  if (mode === "first-run") {
    return hasAuthToken ? { kind: "welcome" } : { kind: "auth" };
  }
  return { kind: "identity", draft: { label: "", hostname: "" } };
}
```

`<DoneStep>` renders differently per mode (first-run shows "Start chatting →"; add-host shows "Add another / Close"). Everything else is identical.

### Mount logic

```tsx
// in AppLayout (or BootstrapEffects sibling)
const { hosts, loading } = useHosts();
const dismissed = useOnboardingDismissed();    // reads localStorage flag + server flag
const authMissing = !useSettingsStore(s => s.authToken);

const showFirstRun =
  !loading &&
  !dismissed &&
  (hosts.length === 0 || authMissing);

return (
  <>
    {/* normal app shell */}
    {showFirstRun && <FirstRunOverlay onDismiss={…} />}
  </>
);
```

### Data flow — happy path (first-run, fresh user with Ollama on localhost)

```
mount FirstRunOverlay
  → useOnboardingMachine() loads from localStorage (empty)
  → initialStep("first-run", true) → { kind: "welcome" }
  → background POST /api/hosts/probe { hostname: "localhost", services: [] }
  → user clicks "Use local LLM" on WelcomeStep
  → ENTER_STEP("discover", { hostname: "localhost", results: <cached> })
  → user reviews 9 probe results, clicks Next
  → POST /api/hosts → hostId
  → ENTER_STEP("bind") → POST /api/onboarding/recommend-bindings
  → suggestions: [{ capability: "summarize", providerId: "ollama", … }, …]
  → user confirms, BINDINGS_COMMITTED writes each via PUT /api/capabilities/:cap
  → ENTER_STEP("models") → POST /api/onboarding/model-gaps
  → gap: { capability: "embed", status: "missing-model", recommended: "pplx-embed-v1" }
  → user clicks Install → POST /api/install-runs → SSE attaches → progress
  → DoneStep ("3 capabilities bound, 1 model installing — you can start chatting now")
```

---

## Components

### Step component contract

```ts
interface StepProps<S extends Step> {
  state: S;                              // narrowed step state
  mode: OnboardingMode;
  dispatch: (action: OnboardingAction) => void;
  onClose: () => void;                   // skip / dismiss / close — same handler
}
```

`<OnboardingFlow>` is a switch on `state.step.kind`. It owns the chrome: step indicator (1-of-N), persistent **Skip** link (top-right), Back/Next button row, slim error toast slot. Step components only render the body.

### Per-step UI

**`AuthStep`** (first-run only, ~40 lines)
- Header "Enter your auth token"
- `<TextInput type="password" variant="terminal">` + "Where do I find this?" disclosure (points at `server/.auth-token`).
- On submit: `setAuthToken()` in `settingsStore`, POST `/api/system/whoami` to validate, dispatch `ENTER_STEP({ kind: "welcome" })` on success.
- No Back button.
- If `GET /api/system/auth-bootstrap-status` reports `{ tokenFileExists: false }`, show "Token file not found at `server/.auth-token` — start the backend at least once to generate it."

**`WelcomeStep`** (first-run only, ~80 lines)
- Header "Welcome to Bonobo"
- Four click-cards in a 2×2 grid:
  1. **I have a local LLM** → ENTER_STEP discover w/ hostname=localhost, pre-filled with the background-probe results
  2. **Add a remote inference server** → ENTER_STEP identity w/ blank draft
  3. **Use a cloud provider** → dispatches `DISMISS` (writes `dismissed=true` to localStorage + server immediately), then opens Settings → Remote Models tab. Dismissal happens *before* navigation so refreshes don't re-trigger the overlay even if the user adds an API key but no host. Re-entering onboarding only happens via the add-host modal.
  4. **Skip — I'll set this up later** → `DISMISS`. Surfaces a passive banner ("Onboarding incomplete — finish setup") in the chat shell that the user can permanently dismiss after first interaction. (Banner implementation is a small follow-up; not blocking v1.)

**`IdentityStep`** (~50 lines, ports today's Step 1)
- Two `<TextInput>`s: Label, Hostname.
- Pre-fills label from hostname if empty.
- Next disabled until hostname is non-empty.
- "Back" returns to welcome (first-run) or closes the modal (add-host).

**`DiscoverStep`** (~150 lines, expands today's Step 2)
- Triggers `POST /api/hosts/probe { hostname, services: [] }` on mount; server probes all registered providers in parallel.
- Renders one row per probed provider — three visual states:
  - Reachable + discovered: green dot, "ok (12ms) · 4 models found", checkbox pre-checked.
  - Reachable, no detail: green dot, "ok (8ms)", checkbox pre-checked.
  - Offline / error: dim row, collapsed by default under "Show N unreachable".
- "+ Custom port" row kept from today's wizard.
- Next commits the host via `POST /api/hosts`, then advances to `bind`.

**`BindStep`** (~120 lines, NEW)
- Triggers `POST /api/onboarding/recommend-bindings`.
- One card per suggested capability:
  ```
  ┌─────────────────────────────────────────────────────┐
  │ ☑ summarize      via ollama:11434  (qwen3:8b)       │
  │   Currently bound to: melmbox/ollama (replace?)     │
  └─────────────────────────────────────────────────────┘
  ```
- Pre-checked when capability is unbound and host can serve it.
- Unchecked-by-default when capability is already bound elsewhere (shown with "replace?" hint).
- Empty suggestions → auto-advance to `models` (the only auto-advance from this step).
- Next PUTs accepted suggestions to `/api/capabilities/:cap` in parallel with `Promise.allSettled`. Result handling:
  - **All succeed** → user can click Next again to advance, but the chrome auto-clicks Next within 200ms (perceived as auto-advance).
  - **Partial fail** → failed rows render with inline error + per-row Retry. Next stays enabled; clicking it advances regardless of whether the user retried the failures. (User intent: they chose to commit these bindings; partial failure shouldn't trap them.)
  - **All fail** → Next disabled; only Retry available per-row. Skip remains available in chrome (advances to `models` with zero bindings made).

**`ModelsStep`** (~140 lines, NEW)
- Triggers `POST /api/onboarding/model-gaps`.
- One row per `status: "missing-model"`:
  ```
  ┌──────────────────────────────────────────────────────┐
  │ embed needs a model on melmbox/ollama                │
  │   Recommended: argus-ai/pplx-embed-v1 (q8_0, ~600MB) │
  │   [ Install ]      [ Skip this ]                     │
  └──────────────────────────────────────────────────────┘
  ```
- Install button calls `POST /api/install-runs` (existing route, fed by `install_model_for_hardware` macro). Opens SSE `GET /api/install-runs/:runId/events`; renders progress bar + phase label inline.
- "Skip this" dispatches `HIDE_GAP(gapKey)`, which adds the gap's key to `step.hiddenGapKeys`. The row disappears from this step only — the gap is **not** persisted as ignored. Re-running onboarding (e.g. add-host on a different host that shares the same capability binding) or a future Models-page surface will re-surface it. Rationale: hide-forever would need a new `ignored-gaps.json` store and a way to un-ignore; out of scope for v1.
- Step does **not** block on installs completing.
- Empty gaps (after filtering `hiddenGapKeys`) → auto-advance to `done`.

**`DoneStep`** (~50 lines)
- First-run: "You're set up. Start chatting →"
- Add-host: "Host added"
- Body: summary list (bindings made, models installing, services enabled).
- Primary button: "Start chatting" (first-run) or "Close" (add-host).
- Secondary: "Add another host" (add-host only) → ENTER_STEP identity with blank draft.

### State ownership

| State | Owned by |
|---|---|
| Onboarding flow state (current step, history, dismissed) | `useOnboardingMachine` hook (reducer + localStorage) |
| Host list | existing `useHosts()` |
| Capability list + bindings | existing `useCapabilities()` |
| Auth token | existing `settingsStore` |
| Install progress (per runId) | existing `useInstallRun(runId)` *(if missing, add — backed by the SSE route)* |

The machine does not duplicate host/capability data — it stores IDs/keys only.

### What today's `AddHostWizard` becomes

Deleted. Its three steps map to: Identity (kept), Probe (expanded into `DiscoverStep`), Done (replaced by the `bind`+`models`+`done` chain). Custom-port row moves into `DiscoverStep` unchanged.

### `@bonobo/ui` dependencies

Uses existing primitives only: `<Button>`, `<TextInput>`, `<Modal>`, `<Modal.Footer>`, `<Alert>`. **No new library components.** Full-screen overlay is a host-side `position: fixed` div styled in `FirstRunOverlay.module.css`.

---

## Data flow

### New shared types

```ts
// shared/src/onboarding.ts (new file)

export interface BindingSuggestion {
  capability: string;                  // "embed", "vector-store", …
  hostId: string;
  providerId: string;
  port: number;
  modelHint?: string;                  // informational
  currentBinding?: {
    hostId: string;
    providerId: string;
    label: string;                     // human-readable for "replace?" hint
  };
}

export interface ModelGap {
  capability: string;
  hostId: string;
  providerId: string;
  status: "ok" | "missing-model" | "model-unreachable";
  recommended?: {
    repoId: string;                    // HF repoId or "ollama:<tag>"
    quantHint?: string;
    sizeBytes?: number;
    rationale: string;
  };
}
```

Schemas live in `shared/` so the frontend can `.parse()` at the trust boundary. Both endpoints return `{ data: T }` envelopes for `jsonValidated` consistency.

### API contracts

| Method+Path | Purpose | Notes |
|---|---|---|
| `POST /api/hosts/probe` *(expanded)* | Probes all registered providers when `services` is empty | Today requires explicit `services[]`. New: empty/missing → fan out to `providerRegistry.listAll()` with each provider's `defaultPort`. Server uses `Promise.allSettled` with a per-probe 5s timeout enforced via `AbortController`; single response returns when all settled. Worst-case latency = 5s regardless of host count. Backward-compatible. |
| `POST /api/onboarding/recommend-bindings` | `{ hostId }` → `BindingSuggestion[]` | Server runs the (provider → capability) matrix already encoded in `providers/registry.ts`. Sorted unbound-first. |
| `POST /api/onboarding/model-gaps` | `{ hostId?: string }` → `ModelGap[]` | Omitting `hostId` returns gaps across all bound capabilities. Passing `hostId` filters to gaps whose binding lives on that host — used by `ModelsStep` to scope to the just-added host. Inspects bound provider URLs (Ollama `/api/tags`, llama-server preset list). Recommendations from `server/data/recommended-models.json`. |
| `POST /api/onboarding/dismiss` | `{ dismissed }` → `{ dismissedAt }` | Writes `server/data/onboarding-state.json`. |
| `GET /api/onboarding/state` | → `{ dismissedAt }` | Paired with dismiss; read on boot to seed frontend dismissed flag. |
| `GET /api/system/auth-bootstrap-status` | → `{ tokenFileExists }` | No auth required. ~5 LoC. Detects "token file not yet generated" case for `AuthStep`. |

Existing endpoints used unchanged:
- `POST /api/hosts` — commit host
- `PUT /api/capabilities/:capability` — set binding
- `POST /api/install-runs` + `GET /api/install-runs/:runId/events`
- `POST /api/system/whoami` — auth validation

### Recommender logic

**`server/src/services/onboarding/bindingRecommender.ts`** (~30 LoC):
1. Load host + enabled services.
2. Load current bindings via `getAllBindings()`.
3. For each capability, find providers that support it (each provider's `capabilities: Capability[]` declaration).
4. Emit `BindingSuggestion` for every (capability, host-service) pair where the host has an enabled service whose provider supports the capability. Populate `currentBinding` from step 2.

**`server/src/services/onboarding/modelGapDetector.ts`** (~80 LoC):
- For each `(capability, binding)` pair:
  - Ollama: GET `/api/tags`; check whether any tag matches the capability's expected model class.
  - llama-server / openai-compat: read the active preset; if no preset or `findPreset()` is null → gap.
  - Qdrant / Meilisearch: no model concept — `status: "ok"`.
- Recommendations from `server/data/recommended-models.json`:
  ```json
  {
    "embed.ollama":     { "repoId": "ollama:argus-ai/pplx-embed-v1:q8_0",
                          "rationale": "Default embedder; matches knowledge-config" },
    "summarize.ollama": { "repoId": "ollama:qwen3:8b-q4_K_M",
                          "rationale": "8B summarizer, fits 16GB VRAM" },
    "vision.openai-compat": null
  }
  ```
  `null` → "no auto-recommendation; show 'pick manually' link".

### Persistence

**Frontend** (`localStorage`, key `bonobo.onboarding.v1`):
```ts
interface PersistedState {
  version: 1;
  mode: OnboardingMode;
  step: SerializableStep;            // Sets → arrays
  history: SerializableStep[];
  dismissed: boolean;
}
```
Persist on every reducer transition. On hydrate: version mismatch or invalid persisted `hostId` → reset to initial state.

**Backend** (`server/data/onboarding-state.json`):
```json
{ "dismissedAt": "2026-05-15T14:32:00Z" }
```
Covers fresh-browser scenarios after the user finished setup elsewhere.

### Resume rules

| Resumed at | Behavior |
|---|---|
| `auth` | Restart at `auth` (token is cleared anyway). |
| `welcome` | Re-mount; localhost background probe re-fires. |
| `identity` | Draft persisted; pre-fill. |
| `discover` | Results not persisted (stale risk). Re-mount with empty results, fresh probe. |
| `bind` | `GET /api/hosts/:hostId` validates; if 404 reset to initial. |
| `models` | Re-fetch gaps; in-flight installs survive in `install_runs` table; SSE reconnects via `useInstallRun(runId)`. |
| `done` | Auto-dispatch DISMISS (effectively done). |

### Concurrency rules

- **Two tabs open during first-run**: `storage` event broadcasts state changes; both tabs render the same step. Reducer is deterministic. Duplicate host create 409s (existing dedupe by hostname).
- **Probe in flight + user clicks Back**: probe completion dropped — reducer ignores `PROBE_COMPLETE` when current step kind doesn't match. `requestId` carried in action also gates stale completions.
- **Install runs continue past Done**: owned by install pipeline; closing overlay doesn't cancel them. Models tab shows continued progress.

---

## Error handling

### Philosophy

Onboarding is privileged-but-fragile: users are patient setting up, but failures here drive away first-timers. Rules:

1. **Never block forward progress on infrastructure failure.** Skip is always available in the chrome.
2. **Always surface what failed, in plain language, in-place.** No silent failures. Errors adjacent to the failing thing; Retry where meaningful.
3. **Partial success is fine.** 4 of 5 bindings? Move on. 2 of 3 installs? Move on.
4. **Don't let an async op contradict the user's current intent.** Reducer drops stale completions.
5. **Server is source of truth on resume.** Re-validate hostId/binding/runId before resuming.

### Per-failure UX

| Failure | UX |
|---|---|
| `/api/hosts/probe` 5xx | Inline error + Retry; no advance. |
| Probe per-row timeout (5s) | Row marked "timeout"; others render normally. |
| `POST /api/hosts` fails | Inline error on DiscoverStep Next click; stay at `discover`. |
| `recommend-bindings` empty | Auto-advance to `models` with toast. |
| `recommend-bindings` fails | Error + Skip + Retry. Skip → `models`. |
| `PUT /api/capabilities/:cap` partial fail | Per-row "failed: {reason}"; other rows commit; Next stays enabled. |
| `model-gaps` fails | Skip + Retry. Skip → `done` with warning chip. |
| Install start fails | Per-row inline error; retain other rows. |
| Install SSE error mid-stream | Row shows error; "Retry install"; can still advance. |
| Auth 401 | AuthStep inline error; input stays focused. Token NOT written to store until validation succeeds. |
| Network down | Backend-unreachable banner at overlay top. |

### Edge cases (named for traceability)

- **E1 — Hosts exist but auth token lost**: gate on `hosts.length === 0 && !loading) || !authToken`. Auth missing → show `AuthStep` only; re-evaluate on success.
- **E2 — Redo onboarding**: no dedicated entry. Settings → Hosts empty state offers Add host, which mounts the same flow.
- **E3 — Firewalled per-port host**: per-row 5s timeout; collapsed unreachable list.
- **E4 — Probe races**: `requestId` on `PROBE_COMPLETE` drops superseded results.
- **E5 — Host deleted in another tab during `bind`**: 404 on hostId fetch → dispatch `RESET_TO_IDENTITY` with notice "The host you were configuring was removed. Restart?" Single button: Restart (returns to `identity` step with blank draft).
- **E6 — Capability bound elsewhere between recommend and PUT**: idempotent PUT wins last; matches existing semantics.
- **E7 — Install completes after binding made**: gap detector re-poll reports `ok`; binding picks up new model automatically (no model-name in binding object).
- **E8 — Quant too large for VRAM**: pipeline's `pick_optimal_quant` enforces fit; pipeline error shown verbatim.
- **E9 — Long install from previous session**: server-owned; appears in Models tab. Onboarding only attaches SSE for installs it started this session.
- **E10 — Server mid-restart**: 502 → Retry. State preserved.
- **E11 — Malformed token**: 401; token not written to store.
- **E12 — User opens Settings during overlay**: Settings drawer has higher z-index intentionally — matches "never block".
- **E13 — `server/.auth-token` missing**: detected via `GET /api/system/auth-bootstrap-status`; AuthStep shows explicit message.
- **E14 — Reducer + persistence drift**: `version: 1` mismatch → wipe to initial state; info-log the wipe.

### Explicitly out of scope

- Offline first-run (backend unreachable → "Backend unreachable" + Retry; no read-only UI).
- Concurrent admin actions (e.g. CLI deleting a host while UI binds it) — surface error, retry; no CRDT merge.
- Resuming installs from previous browser sessions — covered by pipeline's orphan-resume on boot.

---

## Testing

### Strategy

Three layers, mapped to existing project conventions:

1. **Deterministic units** (`*.test.ts`, Bun runner, no network) — reducer, selectors, helpers, server-side recommenders. Each suite <1s.
2. **Route tests** (`*.test.ts`, Hono fetcher in-process) — the three new `/api/onboarding/*` endpoints + the probe expansion. Mock at the registry/capability-store seam.
3. **Live integration** (`*.live.ts`, tag-gated) — one end-to-end smoke against melmbox proving probe-all + recommend-bindings produce real results.

No Playwright additions in v1. The state machine is the test surface, not the DOM.

### Test inventory

**Frontend reducer** (`src/components/onboarding/__tests__/machine.test.ts`) — ~34 cases:
- `initialStep` for all (mode, hasAuthToken) combinations
- Transitions for every action × step combination
- `SKIP` per-step destination table (one assertion per row of the Skip table in §1)
- `DISMISS` from each step writes `dismissed = true`
- `PROBE_COMPLETE` requestId stale-drop
- `PROBE_COMPLETE` arriving during `welcome` writes to `cachedProbes`, not active step
- `ENTER_STEP("discover")` consumes a fresh (<60s) `cachedProbes` entry; ignores stale (>60s)
- `BINDINGS_COMMITTED` with all-success → user-clickable Next; partial fail → Next stays enabled with failed rows marked
- `HIDE_GAP` adds to `hiddenGapKeys`; auto-advance fires when all visible gaps hidden/installed
- `RESET_TO_IDENTITY` clears `hostId` and history; returns to blank-draft `identity`
- `SUGGESTIONS_LOADED` / `GAPS_LOADED` empty → auto-advance
- Persistence roundtrip (Sets ↔ arrays, including `hiddenGapKeys` and `cachedProbes`)
- Version-mismatch hydrate → initial state
- One end-to-end happy-path "smoke" driving the full reducer

**Frontend hook** (`useOnboardingMachine.test.ts`) — ~6 cases:
- localStorage hydrate populates state
- Corrupt / version-wrong → initial + log
- Dispatch writes within a microtask
- `storage` event from another tab updates state
- Server hostId-no-longer-exists resets
- `/api/onboarding/state` dismissed flag overrides localStorage

**Frontend step components** (`*.test.tsx`) — only non-trivial conditional rendering:
- `OnboardingFlow.test.tsx` — right step rendered per kind; Skip always present except `done`; Back disabled on entry.
- `WelcomeStep.test.tsx` — 4 cards; click dispatches.
- `DiscoverStep.test.tsx` — unreachable collapse; pre-check matches ok-status; custom-port appends.
- `BindStep.test.tsx` — pre-check rules; "replace?" hint; empty auto-advance.
- `ModelsStep.test.tsx` — install fires; SSE progress; "Skip this" doesn't block Next.

`AuthStep`, `IdentityStep`, `DoneStep` covered transitively via `OnboardingFlow.test.tsx`.

**Backend route tests** (`server/src/__tests__/routes/onboarding.test.ts`) — ~12 cases:
- `probe` with empty `services` → full registry fan-out
- `probe` with explicit services → unchanged (regression guard)
- `recommend-bindings` happy path
- `recommend-bindings` with already-bound capability → `currentBinding` set
- `recommend-bindings` host satisfying nothing → `[]`
- `recommend-bindings` unknown hostId → 404
- `model-gaps` Ollama with embedding tag → `ok`
- `model-gaps` Ollama without → `missing-model` + recommended
- `model-gaps` Ollama unreachable → `model-unreachable`
- `dismiss` round-trip via `state`
- `auth-bootstrap-status` token-exists / missing branches (tmpdir)

**Backend recommender units** — ~12 cases:
- `bindingRecommender.test.ts` (~8): pure function fixtures + ordering rules
- `modelGapDetector.test.ts` (~4): mock tags-fetcher + preset-reader; `ok`/`missing-model`/`model-unreachable`

**Live integration** (`server/src/__tests__/onboarding.live.ts`) — 2 cases:
- Probe localhost + melmbox in parallel; assert all providers return shape
- `recommend-bindings` against melmbox returns expected capabilities (summarize/embed/vector-store)

`beforeAll` throws loud if `melmbox:11434` and `melmbox:6333` unreachable.

**Schema-drift assertions** (boot-time, `bootstrap/app.ts`):
- `recommended-models.json` keys reference known capabilities + providers
- Every `Capability.provider` referenced by `bindingRecommender` exists in `providerRegistry`
- Drift → `process.exit(78)` before HTTP bind

### Coverage targets

No CI gate. Reducer line coverage >95% (uncovered branch = missed transition); tracked manually during PR review.

### Test count

≈ 82 added (34 reducer + 6 hook + 14 step components + 12 route + 12 recommender + 2 live + 2 drift). ~85% deterministic; runs under 5s.

---

## Implementation order (preview — formalized in the plan)

1. **Backend foundation** — types in `shared/`, new endpoints, recommenders, drift assertions.
2. **Reducer + hook + persistence** — deliberately landed before any UI so tests exercise the machine in isolation.
3. **`OnboardingFlow` + first three steps** (Auth, Welcome, Identity) — first useful slice; replaces `AuthRequiredBanner` for first-run.
4. **`DiscoverStep`** — replaces today's wizard probe step. Old wizard still wired to capability binding via Settings.
5. **`BindStep`** — wires up suggestion API; old wizard's "Done" punt now redundant.
6. **`ModelsStep`** — connects to install pipeline.
7. **`DoneStep` + mount logic** — `FirstRunOverlay`, `AddHostModal`; delete `AddHostWizard`; cut over `HostsPanel` import.
8. **Live integration test + polish** — error UX pass, copy review.

---

## Open questions

None blocking. Resolved during brainstorm:
- Unified first-run + add-host (Q1)
- Probe every registered provider (Q2)
- Auto-suggest, user confirms bindings (Q3)
- Detect + recommend + install on demand for models (Q4)
- Both welcome screen + auto-probe localhost (Q5)
- Cloud providers stay separate (deep-link from welcome) (Q6)
- Full-screen overlay on first-run, modal on add-host (Q7)
- User-controlled skip on every step (Q8)
- Auth token as Step 0 of first-run if missing (Q9)
