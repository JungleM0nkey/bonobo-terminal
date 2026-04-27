import { useEffect, useState, useCallback } from "react";
import { apiFetch, fetchJson } from "../../../services/api";
import { SettingRow } from "../SettingSection";

interface VideoModelDef {
  id: string;
  label: string;
  description: string;
  speed: string;
  vram: string;
}

interface VideoModelState {
  models: VideoModelDef[];
  activeModelId: string;
}

export function VideoModelSelector() {
  const [state, setState] = useState<VideoModelState | null>(null);
  const [switching, setSwitching] = useState(false);

  const fetchState = useCallback(async () => {
    try {
      const data = await fetchJson<VideoModelState>("/api/system/video-model");
      if (data) setState(data);
    } catch { /* offline */ }
  }, []);

  useEffect(() => { fetchState(); }, [fetchState]);

  const handleSelect = async (modelId: string) => {
    if (switching || modelId === state?.activeModelId) return;
    setSwitching(true);
    try {
      const res = await apiFetch("/api/system/video-model", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ modelId }),
      });
      if (res.ok) {
        setState((prev) => prev ? { ...prev, activeModelId: modelId } : prev);
      }
    } catch { /* offline */ }
    setSwitching(false);
  };

  if (!state) return null;

  return (
    <>
      {state.models.map((m) => {
        const isActive = m.id === state.activeModelId;
        return (
          <SettingRow
            key={m.id}
            label={m.label}
            description={m.description}
            active={isActive}
            disabled={switching && !isActive}
            onClick={() => handleSelect(m.id)}
          >
            <span style={{
              fontFamily: "var(--font-mono)",
              fontSize: 9,
              color: "var(--bonobo-color-dimmed)",
              whiteSpace: "nowrap",
            }}>
              {m.speed}
            </span>
          </SettingRow>
        );
      })}
    </>
  );
}
