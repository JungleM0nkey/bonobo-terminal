/**
 * Per-preset preference mutation. Backs the Preferences toggles in
 * ModelDetailWindow ("Visible in provider selection", "Default startup
 * model"). The matching GET endpoint enriches each preset with `hidden`
 * + `isDefault` so the UI can seed initial toggle state without a second
 * round-trip.
 */
import { apiFetch } from "./api.js";

export interface PresetPrefsPatch {
  /** When true, hide from Settings → Providers → Local. */
  hidden?: boolean;
  /** When true, mark this preset as the boot-default. Passing `false` on
   *  a non-default preset is a no-op; on the current default it clears
   *  the override (and the JSON config's defaultPresetId takes over). */
  isDefault?: boolean;
}

export interface PresetPrefsResponse {
  id: string;
  hidden: boolean;
  isDefault: boolean;
}

/** PATCH /api/llama/presets/:id with the requested preference change. */
export async function apiUpdatePreset(
  id: string,
  patch: PresetPrefsPatch,
): Promise<PresetPrefsResponse> {
  const res = await apiFetch(`/api/llama/presets/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  if (!res.ok) {
    let detail = "";
    try {
      const body = (await res.json()) as { error?: string };
      detail = body.error ?? "";
    } catch {
      /* non-JSON error body */
    }
    throw new Error(detail || `PATCH /api/llama/presets failed: ${res.status}`);
  }
  return (await res.json()) as PresetPrefsResponse;
}
