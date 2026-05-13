import { useMemo } from "react";
import type { RemoteModel, RemoteProvider } from "@bonobo/shared-schemas";
import { useRemoteModelsStore } from "../../../stores/remoteModelsStore.js";
import { RemoteCatalogRow } from "../../../views/models/components/RemoteCatalogRow.js";
import type { ModelPreset } from "./modelPanelTypes.js";

interface RemotePresetRowProps {
  preset: ModelPreset;
  provider: RemoteProvider;
  isActive: boolean;
  isLoading: boolean;
  disabled: boolean;
  onSelect: (presetId: string) => void;
}

/**
 * Adapter that renders an enabled remote preset using `<RemoteCatalogRow>`
 * so the Settings drawer's Remote-mode list mirrors the Models > Remote tab
 * visually (8-tag capability chips, context badge, pricing, deprecation
 * chip, etc.) while keeping click-to-activate / drag-to-reorder semantics.
 *
 * The row's rich metadata comes from the live catalog in
 * `useRemoteModelsStore` when present; for presets whose catalog row hasn't
 * loaded yet (or has been removed upstream), a minimal RemoteModel is
 * synthesized from the preset fields so the row always renders something
 * useful.
 */
export function RemotePresetRow({
  preset,
  provider,
  isActive,
  isLoading,
  disabled,
  onSelect,
}: RemotePresetRowProps) {
  const catalogModel = useRemoteModelsStore((s) => {
    if (!preset.remoteModelId) return undefined;
    return s.catalogs[provider.providerId]?.models.find(
      (m) => m.modelId === preset.remoteModelId,
    );
  });

  const model = useMemo<RemoteModel>(() => {
    if (catalogModel) return catalogModel;
    // Synthesize from the preset so the row still renders before the
    // catalog has loaded (or when the upstream catalog no longer lists
    // a preset the user is keeping around locally).
    const pricing = preset.pricing
      ? {
          inputPerMillion: preset.pricing.inputPerMillion,
          outputPerMillion: preset.pricing.outputPerMillion,
        }
      : null;
    return {
      providerId: provider.providerId,
      modelId: preset.remoteModelId ?? preset.id,
      displayLabel: preset.label,
      description: preset.briefDescription ?? preset.description ?? null,
      capabilities: {
        contextLength: preset.contextSize ?? null,
        maxOutputTokens: null,
        supportsVision: preset.vision === true,
        supportsTools: preset.nativeToolCalling === true,
        supportsThinking: typeof preset.thinkingBudget === "number",
        pricing,
        tier: null,
      },
      capabilitySource: "fallback",
      deprecated: false,
      replacedBy: null,
      enabled: true,
      presetId: preset.id,
      firstSeenAt: 0,
      lastSeenAt: 0,
      enabledAt: null,
    };
  }, [catalogModel, preset, provider.providerId]);

  // The catalog uses `modelId` as the action key; the slideout activation
  // wants the preset id. Bridge via `presetId` on the resolved model with a
  // safe fallback to the preset.
  const handleSelect = (): void => {
    onSelect(preset.id);
  };

  return (
    <RemoteCatalogRow
      model={model}
      provider={provider}
      compact
      activation={{
        kind: "select",
        isActive,
        isLoading,
        disabled,
        onSelect: handleSelect,
      }}
    />
  );
}
