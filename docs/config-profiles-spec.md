# Config Profiles — Design Spec

## Context

Bonobo Terminal has settings scattered across multiple layers:

| Layer | Storage | Examples |
|-------|---------|----------|
| Frontend UI preferences | `localStorage` (Zustand persist) | Terminal theme, font size, hidden tabs, word wrap |
| Inference tuning | `server/data/preset-overrides.json` | GPU layers, context size, temperature, etc. |
| API keys | `server/data/api-keys.json` | Third-party service credentials |
| VPN proxy | Server runtime state | Current proxy URL |
| Agents | `server/data/agent-config.json` | Per-agent model overrides |
| Video model | `server/data/video-model.json` | Active video model selection |

Users need to save "config profiles" — named snapshots of all these settings — to quickly switch between different setups (e.g., "coding mode", "creative mode", "offline", "development").

---

## Goals

1. Export all relevant settings to a single portable JSON file
2. Import profiles to restore a saved configuration
3. Manage profiles (create, rename, delete, duplicate) from a new **Profiles footer** in the Settings drawer
4. Profiles are stored in `server/data/config-profiles.json` (follows existing `jsonFileStore` atomic-write pattern)
5. JSON Schema defines the profile format (`server/data/schemas/config-profiles.schema.json`)

---

## Non-Goals

- Syncing profiles across machines (future consideration)
- Profile versioning or diffing
- Importing individual settings (full profile restore only)
- Encrypting profiles at rest (token values are already stored as plain text in `api-keys.json`)

---

## Profile Schema

```jsonc
// server/data/schemas/config-profiles.schema.json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "Config Profiles",
  "description": "Named snapshots of bonobo-terminal settings",
  "type": "object",
  "properties": {
    "profiles": {
      "type": "object",
      "additionalProperties": { "$ref": "#/$defs/profile" }
    }
  },
  "$defs": {
    "profile": {
      "type": "object",
      "properties": {
        "name":        { "type": "string", "description": "Display name" },
        "description": { "type": "string", "description": "Optional description" },
        "createdAt":   { "type": "string", "format": "date-time" },
        "updatedAt":   { "type": "string", "format": "date-time" },
        // ── Frontend / UI preferences ───────────────────────────
        "frontend": {
          "type": "object",
          "properties": {
            "terminalTheme":   { "type": "string" },
            "terminalFontSize": { "type": "integer", "minimum": 8, "maximum": 24 },
            "codeWordWrap":    { "type": "boolean" },
            "hiddenTabs":      { "type": "array", "items": { "type": "string" } }
          },
          "additionalProperties": false
        },
        // ── Inference tuning (per-preset overrides) ────────────
        "inference": {
          "type": "object",
          "properties": {
            // Active preset ID
            "activePresetId": { "type": ["string", "null"] },
            // Global overrides applied to all presets
            "globalOverrides": { "$ref": "#/$defs/overrideObject" },
            // Preset-specific overrides (keyed by preset ID)
            "presetOverrides": {
              "type": "object",
              "additionalProperties": { "$ref": "#/$defs/overrideObject" }
            }
          },
          "additionalProperties": false
        },
        // ── VPN Proxy ───────────────────────────────────────────
        "vpnProxy": {
          "type": "object",
          "properties": {
            "proxyUrl": { "type": ["string", "null"] }
          },
          "additionalProperties": false
        },
        // ── API Keys ─────────────────────────────────────────────
        // Stored as plain key-value map. Import replaces entire set.
        "apiKeys": {
          "type": "object",
          "additionalProperties": { "type": "string" }
        },
        // ── Video Model ─────────────────────────────────────────
        "videoModel": {
          "type": "object",
          "properties": {
            "modelId": { "type": ["string", "null"] }
          },
          "additionalProperties": false
        },
        // ── Agents (per-agent model overrides) ──────────────────
        "agents": {
          "type": "object",
          "additionalProperties": { "type": "string" }  // agentId → modelId
        },
        // ── Toolbox ──────────────────────────────────────────────
        // BuiltinToolsSection: which tools are enabled
        "builtinTools": {
          "type": "array",
          "items": { "type": "string" }  // tool IDs that are enabled
        },
        // ExternalSources: MCP server configs
        "externalSources": {
          "type": "array",
          "items": { "$ref": "#/$defs/externalSource" }
        },
        // Infrastructure: server configs
        "infrastructure": {
          "type": "array",
          "items": { "$ref": "#/$defs/infrastructureServer" }
        }
      },
      "required": ["name", "createdAt", "updatedAt"],
      "additionalProperties": false
    },
    "overrideObject": {
      // Mirrors server/data/schemas/preset-overrides.schema.json OverrideObject
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "gpuLayers":       { "type": "integer", "minimum": 0, "maximum": 999 },
        "autoFit":         { "type": "boolean" },
        "fitMargin":       { "type": "integer" },
        "cpuMoe":          { "type": "boolean" },
        "contextSize":     { "type": "integer", "minimum": 512 },
        "batchSize":       { "type": "integer" },
        "ubatchSize":      { "type": "integer" },
        "cacheTypeK":      { "type": "string" },
        "cacheTypeV":      { "type": "string" },
        "cacheRam":        { "type": "integer", "minimum": -1 },
        "threads":         { "type": "integer", "minimum": 1, "maximum": 128 },
        "parallelSlots":   { "type": "integer", "minimum": 1, "maximum": 32 },
        "flashAttention":  { "type": "boolean" },
        "specType":        { "type": ["string", "null"] },
        "specNgramSizeN":  { "type": ["integer", "null"] },
        "draftMin":        { "type": ["integer", "null"] },
        "draftMax":        { "type": ["integer", "null"] },
        "nativeToolCalling": { "type": "boolean" },
        "thinkingBudget":  { "type": ["integer", "null"] },
        "temperature":     { "type": "number", "minimum": 0, "maximum": 2 },
        "topP":            { "type": "number", "minimum": 0, "maximum": 1 },
        "minP":            { "type": "number", "minimum": 0, "maximum": 1 },
        "repeatPenalty":   { "type": "number", "minimum": 1, "maximum": 3 }
      }
    },
    "externalSource": {
      "type": "object",
      "properties": {
        "id":       { "type": "string" },
        "name":     { "type": "string" },
        "type":     { "type": "string" },  // "mcp", "custom", etc.
        "enabled":  { "type": "boolean" },
        "config":   { "type": "object" }   // type-specific config blob
      },
      "required": ["id", "name", "type"],
      "additionalProperties": false
    },
    "infrastructureServer": {
      "type": "object",
      "properties": {
        "id":       { "type": "string" },
        "name":     { "type": "string" },
        "url":      { "type": "string" },
        "enabled":  { "type": "boolean" }
      },
      "required": ["id", "name", "url"],
      "additionalProperties": false
    }
  }
}
```

---

## Profile File Storage

**Location:** `server/data/config-profiles.json`

**Persistence:** Atomic write via `jsonFileStore.ts` (`saveJson` → tmp file → rename).

**In-memory cache:** Lazy-loaded, invalidated on write. Follows the same pattern as `presetOverrides.ts`.

---

## Profile Data Flow

### Snapshot Creation (Export)

When user clicks "Save Profile":

1. **Frontend** gathers current settings from all sources:
   - `settingsStore` (frontend prefs) via `useSettingsStore.getState()`
   - Fetches `/api/llama/overrides` for inference tuning
   - Fetches `/api/vpn-gateway/proxy` for proxy URL
   - Fetches `/api/system/video-model` for video model
   - Reads `builtinTools`, `externalSources`, `infrastructure` from component state (passed up from child components)
   - Agents from `/api/agents`

2. **Frontend** POSTs to `/api/profiles` with the assembled profile object

3. **Server** validates against schema, assigns `createdAt`/`updatedAt`, saves to `config-profiles.json`

### Profile Restore (Import)

When user selects a profile to restore:

1. **Frontend** sends `POST /api/profiles/:id/restore` (or `PUT /api/profiles/:id` to replace)

2. **Server** applies settings in this order:
   - `apiKeys` → writes to `server/data/api-keys.json`
   - `inference` → calls `presetOverrides.ts` functions to update overrides
   - `vpnProxy` → calls VPN proxy endpoint
   - `videoModel` → writes to `server/data/video-model.json`
   - `agents` → calls agent config endpoint
   - `frontend` → returns data to frontend; frontend applies via `useSettingsStore.setState()`

3. **Frontend** receives confirmation and reloads affected components

---

## UI: Profiles Footer in Settings Drawer

### Location

A new **footer bar** at the bottom of the `SettingsDrawer` component, above the drawer handle. The footer appears on **all tabs** (local, remote, toolbox, agents, kb, general).

### Visual Design

```
┌─────────────────────────────────────────────────────────────┐
│  [Current profile: "Coding"]        [▼ Load] [💾 Save] [⚙]  │
└─────────────────────────────────────────────────────────────┘
```

- Left: Dropdown showing current profile name (or "No profile")
- Right: **Load** (dropdown with saved profiles), **Save** (opens name dialog), **Settings** gear (opens profile management modal)

### Components

**`ProfilesFooter.tsx`** — the footer bar component, rendered inside `SettingsDrawer` below the tab content.

**`ProfilesModal.tsx`** — management modal (rename, delete, duplicate, set description, set as default).

### Interactions

| Action | Behavior |
|--------|----------|
| Click **Load** | Dropdown list of saved profiles. Selecting one triggers restore confirmation. |
| Click **Save** | Opens inline name input (or modal if name conflict). Saves current state as new profile. |
| Click **Settings** gear | Opens `ProfilesModal` with list of all profiles for rename/delete/duplicate/default |
| No profile selected | Shows "Unsaved changes" indicator; saving prompts for profile name |
| Default profile | One profile can be marked as "default" — auto-selected on app start |

---

## API Endpoints

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/api/profiles` | List all profiles (names, IDs, timestamps, descriptions) |
| POST | `/api/profiles` | Create a new profile |
| GET | `/api/profiles/:id` | Get full profile data |
| PUT | `/api/profiles/:id` | Update profile (rename, update description) |
| DELETE | `/api/profiles/:id` | Delete a profile |
| POST | `/api/profiles/:id/restore` | Restore (apply) a profile's settings |
| GET | `/api/profiles/current` | Get the current "active" profile ID (null if unsaved) |
| PUT | `/api/profiles/current` | Set active profile ID |

---

## Server Implementation Plan

1. **Schema** — Create `server/data/schemas/config-profiles.schema.json`

2. **ConfigProfiles class** — `server/src/config/configProfiles.ts`
   - `loadProfiles(): ConfigProfilesMap`
   - `saveProfiles(profiles): void` — atomic write
   - `getProfile(id): Profile | null`
   - `createProfile(data): Profile`
   - `updateProfile(id, data): Profile | null`
   - `deleteProfile(id): boolean`
   - `applyProfile(id): ApplyResult` — restores all settings

3. **Routes** — `server/src/routes/profiles.ts`
   - All REST endpoints above
   - Uses existing store functions where possible (`presetOverrides`, `apiKeyStore`, etc.)

4. **Frontend** — `src/components/settings/ProfilesFooter.tsx` + `ProfilesModal.tsx`
   - Footer added to `SettingsDrawer.tsx`
   - Settings gathered from store + API calls at save time

---

## Open Questions

1. **Conflict resolution on restore** — If a profile's settings conflict (e.g., `apiKeys` already exists), do we merge or replace? **Decision:** Replace for `apiKeys`, merge for `presetOverrides`.

2. **Default profile on startup** — Should the app auto-load the default profile on startup? Or just remember the last-used profile? **Decision:** Last-used profile is remembered; default is manual.

3. **External sources & infrastructure** — These are complex config blobs. Should we snapshot them too, or skip them in v1? **Decision:** Include in v1 schema but skip validation complexity; just serialize as-is.

4. **Auth token** — The `authToken` is a personal credential. Should it be excluded from profiles by default, or included with a warning? **Decision:** Exclude from profiles (users can manually include if they want).

5. **Profile naming** — Unique by ID internally; `name` is display-only and does not need to be unique.
