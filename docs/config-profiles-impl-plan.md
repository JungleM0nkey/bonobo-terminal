# Config Profiles — Implementation Plan

## Overview

The implementation is split into **4 phases**, each producing a working (but incomplete) system that can be extended:

1. **Phase 1 — Schema + Data Layer** (server-only, no UI)
2. **Phase 2 — REST API** (server-only, no UI)
3. **Phase 3 — Frontend UI** (Profiles footer + modal)
4. **Phase 4 — Snapshot & Restore** (connect frontend to backend)

Each phase is self-contained and testable. Tests follow the existing `server/src/__tests__/` mirroring pattern.

---

## Phase 1: Schema + Data Layer

### 1.1 Create the JSON Schema

**File:** `server/data/schemas/config-profiles.schema.json`

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "Config Profiles",
  "type": "object",
  "properties": {
    "profiles": {
      "type": "object",
      "additionalProperties": { "$ref": "#/$defs/profile" }
    },
    "_activeProfileId": { "type": ["string", "null"] },
    "_defaultProfileId": { "type": ["string", "null"] }
  },
  "$defs": {
    "profile": {
      "type": "object",
      "required": ["name", "createdAt", "updatedAt"],
      "properties": {
        "name": { "type": "string" },
        "description": { "type": "string" },
        "createdAt": { "type": "string", "format": "date-time" },
        "updatedAt": { "type": "string", "format": "date-time" },
        "frontend": { "$ref": "#/$defs/frontendSettings" },
        "inference": { "$ref": "#/$defs/inferenceSettings" },
        "vpnProxy": { "$ref": "#/$defs/vpnProxySettings" },
        "apiKeys": { "type": "object", "additionalProperties": { "type": "string" } },
        "videoModel": { "$ref": "#/$defs/videoModelSettings" },
        "agents": { "type": "object", "additionalProperties": { "type": "string" } },
        "builtinTools": { "type": "array", "items": { "type": "string" } },
        "externalSources": { "type": "array", "items": { "$ref": "#/$defs/externalSource" } },
        "infrastructure": { "type": "array", "items": { "$ref": "#/$defs/infrastructureServer" } }
      },
      "additionalProperties": false
    },
    "frontendSettings": {
      "type": "object",
      "properties": {
        "terminalTheme": { "type": "string" },
        "terminalFontSize": { "type": "number" },
        "codeWordWrap": { "type": "boolean" },
        "hiddenTabs": { "type": "array", "items": { "type": "string" } }
      },
      "additionalProperties": false
    },
    "inferenceSettings": {
      "type": "object",
      "properties": {
        "globalOverrides": { "type": "object" },
        "presetOverrides": { "type": "object" },
        "activePresetId": { "type": "string" }
      },
      "additionalProperties": false
    },
    "vpnProxySettings": {
      "type": "object",
      "properties": {
        "proxyUrl": { "type": "string" }
      },
      "additionalProperties": false
    },
    "videoModelSettings": {
      "type": "object",
      "properties": {
        "modelId": { "type": "string" }
      },
      "additionalProperties": false
    },
    "externalSource": {
      "type": "object",
      "properties": {
        "id": { "type": "string" },
        "type": { "type": "string" },
        "url": { "type": "string" }
      },
      "additionalProperties": false
    },
    "infrastructureServer": {
      "type": "object",
      "properties": {
        "id": { "type": "string" },
        "type": { "type": "string" },
        "host": { "type": "string" }
      },
      "additionalProperties": false
    }
  }
}
```

The schema is a direct translation of the spec's profile schema. Inline `$defs` for all sub-types.

### 1.2 Create TypeScript Types

**File:** `server/src/config/configProfiles.ts` (new)

Extract types from schema:

```typescript
export interface Profile {
  name: string;
  description?: string;
  createdAt: string;   // ISO 8601
  updatedAt: string;   // ISO 8601
  frontend?: FrontendSettings;
  inference?: InferenceSettings;
  vpnProxy?: VpnProxySettings;
  apiKeys?: Record<string, string>;
  videoModel?: VideoModelSettings;
  agents?: Record<string, string>;
  builtinTools?: string[];
  externalSources?: ExternalSource[];
  infrastructure?: InfrastructureServer[];
}

export interface ConfigProfilesData {
  profiles: Record<string, Profile>;
  _activeProfileId: string | null;
  _defaultProfileId: string | null;
}
```

### 1.3 Create ConfigProfiles Class

**File:** `server/src/config/configProfiles.ts`

Follows the `presetOverrides.ts` pattern exactly:

```typescript
class ConfigProfiles {
  private static CACHE: ConfigProfilesData | null = null;
  private static PROFILES_PATH = join(SERVER_DATA_DIR, "config-profiles.json");

  static load(): ConfigProfilesData;
  static save(data: ConfigProfilesData): void;  // atomic write
  static getProfile(id: string): Profile | null;
  static createProfile(id: string, data: Omit<Profile, "createdAt" | "updatedAt">): Profile;
  static updateProfile(id: string, patch: Partial<Profile>): Profile | null;
  static deleteProfile(id: string): boolean;
  static getActiveProfileId(): string | null;
  static setActiveProfileId(id: string | null): void;
  static getDefaultProfileId(): string | null;
  static setDefaultProfileId(id: string | null): void;
  static listProfiles(): Array<{ id: string; name: string; description?: string; createdAt: string; updatedAt: string }>;
  static invalidateCache(): void;
}
```

Uses `loadJson` / `saveJson` from `jsonFileStore.ts`. In-memory cache invalidated on write.

### 1.4 Tests

**File:** `server/src/__tests__/config/configProfiles.test.ts`

Mirrors source tree per AGENTS.md convention. Tests:
- Create a profile, verify it persists to disk
- Update a profile
- Delete a profile
- Active/default profile tracking
- Cache invalidation

---

## Phase 2: REST API

### 2.1 Create Profiles Route

**File:** `server/src/routes/profiles.ts`

```typescript
const profilesRoutes = new Hono();

// GET /api/profiles — list all (metadata only, no body)
profilesRoutes.get("/profiles", ...);

// POST /api/profiles — create
profilesRoutes.post("/profiles", ...);

// GET /api/profiles/:id — get full profile
profilesRoutes.get("/profiles/:id", ...);

// PUT /api/profiles/:id — update (rename, description, or full replace)
profilesRoutes.put("/profiles/:id", ...);

// DELETE /api/profiles/:id
profilesRoutes.delete("/profiles/:id", ...);

// Profile ID validation middleware (before route handlers):
// Reject IDs containing "/" or path traversal sequences ("..", ".~", etc.)
// to prevent filesystem escapes via profile IDs. Valid IDs match: /^[a-zA-Z0-9_-]+$/

// GET /api/profiles/current
profilesRoutes.get("/profiles/current", ...);

// PUT /api/profiles/current
profilesRoutes.put("/profiles/current", ...);
```

### 2.2 Register Route

**File:** `server/src/index.ts`

```typescript
import { profilesRoutes } from "./routes/profiles.js";
// ...
app.route("/api", profilesRoutes);
```

**Auth:** All profiles routes must be wrapped with `authMiddleware()`. Add the following at the top of `profilesRoutes`:
```typescript
profilesRoutes.use("*", authMiddleware());
```

### 2.3 Tests

**File:** `server/src/__tests__/routes/profiles.test.ts`

Uses `fetch` against the test server. Tests all endpoints including 404 for missing profile, validation errors.

---

## Phase 3: Frontend UI — Profiles Footer

### 3.1 ProfilesFooter Component

**File:** `src/components/settings/ProfilesFooter.tsx`

A fixed-height bar (32px, matching StatusBar) at the bottom of the `SettingsDrawer`, inside the scrollable content area so it scrolls with content, OR below the content area as a fixed footer — **decision: fixed footer, outside scroll container**.

Structure:
```
[ Current: <Select> ] [ Load <Menu> ] [ Save <Button> ] [ ⚙ <Modal> ]
```

Uses existing `@bonobo/ui` components: `Menu`, `Button`, `Select`.

Props received from parent:
- `activeProfileId: string | null`
- `onLoadProfile(id: string)`
- `onSaveProfile()`
- `profileCount: number`

### 3.2 ProfilesModal Component

**File:** `src/components/settings/ProfilesModal.tsx`

Modal dialog (`@bonobo/ui` Modal) containing:
- List of all profiles with name, description, created date
- Actions per row: **Restore**, **Rename**, **Duplicate**, **Delete**, **Set Default**
- "Create new profile" button at bottom

**Empty state**: When no profiles exist, show a centered message ("No profiles yet") with a "Create your first profile" CTA. The Load menu should likewise show a disabled item ("No profiles") when the list is empty.

Uses `SettingSection` / `SettingRow` for layout consistency with rest of settings UI.

### 3.3 Wire Into SettingsDrawer

**File:** `src/components/settings/SettingsDrawer.tsx`

Add `ProfilesFooter` at bottom of the drawer, below the tab content div. The footer is always visible regardless of active tab.

```tsx
<div className={classes.content}>
  {activeTab === "local" && <ModelPanel ... />}
  {/* ... other tabs */}
</div>
<ProfilesFooter ... />
```

### 3.4 CSS

**File:** `src/components/settings/ProfilesFooter.module.css`

Matches existing settings component styling. Height 40px, same border treatment as `SettingSection`.

---

## Phase 4: Snapshot & Restore

This is the most complex phase — connecting the UI to actual settings capture and apply.

### 4.1 Snapshot Creation (Save Profile)

When user clicks **Save**:

**Step 1: Frontend gathers all settings**

Create a `useProfileSnapshot()` hook that collects:

```typescript
async function gatherSnapshot(): Promise<Omit<Profile, "name" | "createdAt" | "updatedAt">>> {
  // 1. Frontend prefs from settingsStore
  const frontend = {
    terminalTheme: settingsStore.terminalTheme,
    terminalFontSize: settingsStore.terminalFontSize,
    codeWordWrap: settingsStore.codeWordWrap,
    hiddenTabs: settingsStore.hiddenTabs,
  };

  // 2. Inference tuning — fetch from API
  const overridesRes = await fetchJson("/api/llama/overrides");
  const inference = { /* ... */ };

  // 3. VPN proxy
  const vpnRes = await fetchJson("/api/vpn-gateway/proxy");

  // 4. Video model
  const videoRes = await fetchJson("/api/system/video-model");

  // 5. Agents
  const agentsRes = await fetchJson("/api/agents");

  // 6. Toolbox — pass up from child components via SettingsDrawer state
  // (builtinTools, externalSources, infrastructure)

  return { frontend, inference, vpnProxy, apiKeys, videoModel, agents, builtinTools, externalSources, infrastructure };
}
```

**Step 2: Prompt for profile name**

If no active profile, show an inline text input in the footer for the name, then POST `/api/profiles`.

If active profile exists, clicking Save updates that profile in place.

**Step 3: Server validates and persists**

The `createProfile` / `updateProfile` functions in `configProfiles.ts` assign `createdAt`/`updatedAt`.

### 4.2 Profile Restore

When user clicks **Load** or selects a profile from the modal:

**Step 1: Frontend calls `POST /api/profiles/:id/restore`**

**Step 2: Server applies settings in order**

Define an `ApplyResult` type at the top of `configProfiles.ts`:

```typescript
export interface ApplyResult {
  frontend?: FrontendSettings;
  builtinTools?: string[];
  externalSources?: ExternalSource[];
  infrastructure?: InfrastructureServer[];
  errors: Array<{ field: string; message: string }>;
}
```

The `applyProfile(id)` method in `configProfiles.ts`:

```typescript
static applyProfile(id: string): ApplyResult {
  const profile = this.getProfile(id);
  if (!profile) throw new NotFoundError();

  const errors: Array<{ field: string; message: string }> = [];

  // 1. API Keys — replace entire set
  // NOTE: apiKeyStore only has saveApiKey(envVar, key). Add saveAll() to apiKeyStore
  // that loads, merges, and atomically writes the full Record<string, string>, or
  // loop over entries calling saveApiKey individually (less atomic but acceptable).
  if (profile.apiKeys) {
    const saved = loadJson<Record<string, string>>(KEYS_PATH, {});
    const merged = { ...saved, ...profile.apiKeys };
    saveJson(KEYS_PATH, merged, { mode: 0o600 });
  }

  // 2. Inference overrides — merge per-preset
  if (profile.inference) {
    if (profile.inference.globalOverrides) {
      setOverridesFor("_global", profile.inference.globalOverrides);
    }
    for (const [presetId, overrides] of Object.entries(profile.inference.presetOverrides ?? {})) {
      setOverridesFor(presetId, overrides);
    }
    if (profile.inference.activePresetId) {
      setActivePresetId(profile.inference.activePresetId);
    }
  }

  // 3. VPN Proxy
  if (profile.vpnProxy) {
    await saveProxyUrl(profile.vpnProxy.proxyUrl);
  }

  // 4. Video Model
  // NOTE: Verify whether the system route persists video model to disk or only to memory.
  // If persistence is needed, add a save function to videoModels.ts or call the
  // system route (POST /api/system/video-model with { modelId }) which already persists.
  if (profile.videoModel) {
    await fetch("/api/system/video-model", { method: "POST", body: JSON.stringify({ modelId: profile.videoModel.modelId }), headers: { "Content-Type": "application/json" } });
  }

  // 5. Agents
  if (profile.agents) {
    for (const [agentId, model] of Object.entries(profile.agents)) {
      await setAgentModel(agentId, model);
    }
  }

  // 6. Frontend — return to frontend to apply
  return {
    frontend: profile.frontend,
    builtinTools: profile.builtinTools,
    externalSources: profile.externalSources,
    infrastructure: profile.infrastructure,
    errors,
  };
}
```

**Step 3: Frontend applies frontend-specific settings**

On restore, the server returns the `frontend`, `builtinTools`, `externalSources`, `infrastructure` parts. Frontend:
- Updates `settingsStore` for frontend prefs
- Applies toolbox settings via existing API endpoints — **verify these exist before Phase 4**:
  - `builtinTools`: `PUT /api/toolbox/builtin-tools` (or similar)
  - `externalSources`: `PUT /api/mcp/sources` (check `mcp.ts` route)
  - `infrastructure`: `PUT /api/network-registry/infrastructure` (check `networkRegistry.ts`)
  - If any endpoint is missing, it must be added in Phase 4 alongside this work

### 4.3 Pass Toolbox State Up From SettingsDrawer

The toolbox components (BuiltinToolsSection, ExternalSourceSettings, InfrastructureSettings) need to expose their current state so `ProfilesFooter` can read it at save time.

Approach: Add state setters to `SettingsDrawer` that child components call via callbacks:

```typescript
// In SettingsDrawer
const [toolboxSnapshot, setToolboxSnapshot] = useState<ToolboxSnapshot>({
  builtinTools: [],
  externalSources: [],
  infrastructure: [],
});

// Pass setToolboxSnapshot down to toolbox components
// They call it on any change, debounced
```

This keeps the snapshot current without extra fetches.

---

## File Manifest

### New Files (Server)

```
server/data/schemas/config-profiles.schema.json   # Phase 1
server/src/config/configProfiles.ts              # Phase 1
server/src/routes/profiles.ts                    # Phase 2
server/src/__tests__/config/configProfiles.test.ts    # Phase 1
server/src/__tests__/routes/profiles.test.ts          # Phase 2
```

### New Files (Frontend)

```
src/components/settings/ProfilesFooter.tsx       # Phase 3
src/components/settings/ProfilesFooter.module.css # Phase 3
src/components/settings/ProfilesModal.tsx        # Phase 3
src/components/settings/ProfilesModal.module.css  # Phase 3
```

### Modified Files

```
server/src/index.ts                              # Phase 2: register route
src/components/settings/SettingsDrawer.tsx        # Phase 3: add ProfilesFooter
src/components/settings/SettingsDrawer.module.css # Phase 3: footer styling
src/hooks/useProfileSnapshot.ts                  # Phase 4 (new hook)
src/services/apiKeyStore.ts                     # Phase 4: add saveAll() method (or use inline merge)
```

---

## Testing Strategy

| Phase | What to Test | How |
|-------|--------------|-----|
| 1 | ConfigProfiles class CRUD + atomic persistence | `configProfiles.test.ts` — temp dir, load/save cycle |
| 2 | REST endpoints | `routes/profiles.test.ts` — fetch against test server |
| 3 | UI renders, footer appears, modal opens | Manual or Playwright |
| 4 | Full save/restore cycle | Manual e2e test + `profiles.e2e.test.ts` Playwright |

---

## Open Questions to Resolve Before Phase 4

1. **Toolbox state** — Should `BuiltinToolsSection`, `ExternalSourceSettings`, and `InfrastructureSettings` be refactored to use a Zustand store, or keep passing state up via callbacks?
2. **API keys on restore** — `apiKeyStore` has `saveApiKey(envVar, key)` but no `saveAll()`. Either add `saveAll()` to `apiKeyStore` or use the per-key loop approach noted in the restore code.
3. **Agents on restore** — Yes, `PUT /api/agents/:id` already exists and persists via `saveAgentOverride`. This is sufficient.
4. **VPN proxy on restore** — Yes, `PUT /api/vpn-gateway/proxy` already exists. `GeneralSettingsTab` calls it.
5. **Profile naming uniqueness** — Names do not need to be enforced unique (spec decision), but the Load `<Select>` and modal list should disambiguate duplicates visually (e.g., append `(2)`, `(3)` suffix) to avoid confusing UX.
6. **Toolbox endpoints** — Verify that `builtinTools`, `externalSources`, and `infrastructure` have REST endpoints for the frontend to call on restore. See Phase 4 Step 3 note.
7. **Video model persistence** — Confirm `POST /api/system/video-model` persists to disk, not just in-memory. If it doesn't persist, a persistence mechanism must be added.

---

## Dependencies Between Phases

```
Phase 1 (Schema + Data Layer)
  └─ Phase 2 (REST API) ← uses ConfigProfiles class
       └─ Phase 3 (Frontend UI) ← calls Phase 2 endpoints
            └─ Phase 4 (Snapshot & Restore) ← connects UI to backend
```

Phase 3 and Phase 4 can be iterated together — the footer can save/load with stub endpoints first, then real snapshot logic added in Phase 4.

---

## Estimated Effort

| Phase | Complexity | Files |
|-------|-----------|-------|
| 1 — Schema + Data Layer | Low | 3 |
| 2 — REST API | Low-Medium | 2 |
| 3 — Frontend UI | Medium | 4 |
| 4 — Snapshot & Restore | High | 2 + integrations |
