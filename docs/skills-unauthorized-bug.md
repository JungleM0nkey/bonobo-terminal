# Skills Tab "Unauthorized" Error — Root Cause Report

## Error

`error: unauthorized` (HTTP 401) when opening the **Skills** tab in Settings.

## Root Cause

`src/hooks/useSkillsApi.ts` read the auth token from the wrong `localStorage` key:

```typescript
// ❌ WRONG — reads "authToken" key
const token = localStorage.getItem("authToken") || "";
```

The actual token is stored under `"ta-auth-token"` by `src/services/api.ts:4`:

```typescript
const TOKEN_KEY = "ta-auth-token";
```

Since the hook used a non-existent key, the token was always empty → all `/api/skills/*` requests went out without a valid `Authorization: Bearer <token>` header → server returned 401.

## Secondary Defect (would survive a token-key-only fix)

Even after correcting the key, the hand-rolled `req()` used raw `fetch()` and never emitted `ta:auth-required` on a real 401 (e.g., expired/rotated token). Every other API path (`apiFetch` in `services/api.ts:43`, `chatService.ts:238/286`) emits this event so `<AuthRequiredBanner>` and `SettingsDrawer` (`components/settings/SettingsDrawer.tsx:285`) can re-prompt the user. The Skills tab would have stayed silently broken on token expiry.

## Fix Applied

Route through `apiFetch()` instead of duplicating the wrapper. This gives us the correct token (read fresh per request), 401 → `ta:auth-required` propagation, and consistent Content-Type handling for free.

```typescript
import { apiFetch } from "../services/api.js";

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await apiFetch(`/api${path}`, init);
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    throw Object.assign(new Error(body.error ?? "request failed"), { status: res.status, body });
  }
  return (await res.json()) as T;
}
```

## Why Other Hooks Were Fine

A grep across `src/` for `localStorage.getItem("authToken"` confirms `useSkillsApi.ts` was the only consumer of the wrong key. Every other API caller goes through one of the two sanctioned paths:

| Path | Usage |
|------|-------|
| `apiFetch()` from `services/api.ts` | `chatService`, `modelPortalApi`, `downloadService`, `useToolApproval` (via WS), most components |
| `getAuthToken()` direct | `useToolApproval.ts:25`, `useKnowledgeMapStream.ts:72/105`, `terminalService.ts:23`, `chatService.ts:218/265`, `downloadService.ts:65`, `modelPortalApi.ts:321` |

`useLlamaStatus.ts` is a small variant — it accepts `authToken: string | null` as a parameter from its caller, which itself reads via `getAuthToken()`/settings store.

## Affected Files

- `src/hooks/useSkillsApi.ts` — fixed (now uses `apiFetch`)
- `src/services/api.ts:4` — defines the canonical token key (`"ta-auth-token"`)

## Recurrence Prevention

The bug class — a frontend file reading `localStorage` directly with a stale or wrong key — is invisible until runtime and easy to reintroduce by copy-pasting from old code. Two cheap safeguards:

1. **Lint rule**: forbid `localStorage.getItem("authToken"` (and any non-`TOKEN_KEY` variant) anywhere outside `services/api.ts`.
2. **Test**: a `bun test` that greps `src/hooks/` and `src/services/` for `fetch(` calls that are not behind `apiFetch` or that read a hard-coded auth-key string.

Either would have caught this at PR time.
