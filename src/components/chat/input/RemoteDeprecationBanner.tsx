import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Button } from "@bonobo/ui";
import type { RemoteModel } from "@bonobo/shared-schemas";
import { useSettingsStore } from "../../../stores/settingsStore.js";
import { useUIStore } from "../../../stores/uiStore.js";
import {
  useRemoteModelsStore,
  type RemoteCatalogEntry,
} from "../../../stores/remoteModelsStore.js";
import { apiFetch } from "../../../services/api.js";
import classes from "./RemoteDeprecationBanner.module.css";

/**
 * Inline banner shown above the chat composer when the active preset is a
 * remote model the upstream provider has marked deprecated. Offers a
 * one-click switch to `replacedBy` when present.
 *
 * Self-clears when the active preset id changes — there is no dismiss button
 * by design, since the underlying state is "this model will fail when
 * called."
 */
export function RemoteDeprecationBanner() {
  const activePresetId = useSettingsStore((s) => s.model);
  const presetIsRemote = useUIStore((s) => s.presetIsRemote);
  const enabled = useRemoteModelsStore((s) => s.enabled);
  const catalogs = useRemoteModelsStore((s) => s.catalogs);
  const enableModel = useRemoteModelsStore((s) => s.enableModel);
  const loadEnabled = useRemoteModelsStore((s) => s.loadEnabled);
  // Re-fetch when something mutates the preset surface (catalog refresh,
  // enable/disable from the settings drawer, etc.) so the banner reacts to
  // upstream-driven deprecation flips even before the picker is opened.
  const presetChangedSeq = useUIStore((s) => s.presetChangedSeq);

  const [switching, setSwitching] = useState(false);

  useEffect(() => {
    void loadEnabled();
  }, [loadEnabled, presetChangedSeq]);

  // Find the RemoteModel powering the active preset.
  const activeRemote = useMemo<RemoteModel | null>(() => {
    if (!presetIsRemote || !activePresetId) return null;
    return enabled.find((m) => m.presetId === activePresetId) ?? null;
  }, [presetIsRemote, activePresetId, enabled]);

  // Resolve a human-readable label for the replacement modelId. The catalog
  // entry for the same provider is the canonical source — if it's not loaded
  // yet, we degrade gracefully to the raw id.
  const replacementLabel = useMemo<string | null>(() => {
    if (!activeRemote?.replacedBy) return null;
    const entry: RemoteCatalogEntry | undefined =
      catalogs[activeRemote.providerId];
    const hit = entry?.models.find((m) => m.modelId === activeRemote.replacedBy);
    return hit?.displayLabel ?? activeRemote.replacedBy;
  }, [activeRemote, catalogs]);

  const handleSwitch = useCallback(async () => {
    if (!activeRemote?.replacedBy) return;
    const providerId = activeRemote.providerId;
    const replacementModelId = activeRemote.replacedBy;
    setSwitching(true);
    try {
      // Enable the replacement (idempotent — mints a preset if missing).
      await enableModel(providerId, replacementModelId);
      // Read back the freshly-enabled preset so we know its presetId.
      const fresh = useRemoteModelsStore
        .getState()
        .enabled.find(
          (m) =>
            m.providerId === providerId && m.modelId === replacementModelId,
        );
      const newPresetId = fresh?.presetId;
      if (!newPresetId) {
        console.warn(
          "[RemoteDeprecationBanner] enabled model has no presetId; aborting swap",
        );
        return;
      }
      await apiFetch("/api/llama/swap", {
        method: "POST",
        body: JSON.stringify({ presetId: newPresetId }),
      });
    } catch (err) {
      console.error("[RemoteDeprecationBanner] switch failed:", err);
    } finally {
      setSwitching(false);
    }
  }, [activeRemote, enableModel]);

  if (!activeRemote || !activeRemote.deprecated) return null;

  const hasReplacement = !!activeRemote.replacedBy;
  const detail = hasReplacement
    ? "A replacement is available."
    : "Please switch to another model.";

  return (
    <div className={classes.wrap}>
      <Alert color="yellow" variant="light" title="Model deprecated">
        <div className={classes.body}>
          <span className={classes.text}>
            This model is deprecated. {detail}
            {hasReplacement && replacementLabel && (
              <>
                {" "}
                <span className={classes.replacement}>
                  → {replacementLabel}
                </span>
              </>
            )}
          </span>
          {hasReplacement && (
            <Button
              size="xs"
              color="default"
              variant="outline"
              loading={switching}
              onClick={handleSwitch}
            >
              Switch to {replacementLabel ?? activeRemote.replacedBy}
            </Button>
          )}
        </div>
      </Alert>
    </div>
  );
}
