import { useEffect, useState, useCallback } from "react";
import { apiFetch, fetchJson } from "../../services/api";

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
    <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
      {state.models.map((m) => {
        const isActive = m.id === state.activeModelId;
        return (
          <button
            key={m.id}
            type="button"
            disabled={switching}
            onClick={() => handleSelect(m.id)}
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "flex-start",
              gap: 2,
              padding: "6px 8px",
              border: "none",
              borderRadius: 0,
              fontFamily: "var(--font-mono)",
              fontSize: 12,
              cursor: "pointer",
              width: "100%",
              textAlign: "left",
              opacity: switching && !isActive ? 0.5 : 1,
              background: isActive
                ? "light-dark(rgba(0,0,0,0.06), rgba(255,255,255,0.06))"
                : "transparent",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 6, width: "100%" }}>
              <span style={{
                width: 6, height: 6, borderRadius: "50%",
                background: isActive ? "#14b8a6" : "transparent",
                border: isActive ? "none" : "1px solid rgba(128,128,128,0.4)",
                flexShrink: 0,
              }} />
              <span style={{ fontWeight: 600 }}>{m.label}</span>
              <span style={{
                marginLeft: "auto",
                fontSize: 10,
                opacity: 0.5,
              }}>{m.speed}</span>
            </div>
            <span style={{
              fontSize: 10,
              opacity: 0.5,
              paddingLeft: 12,
              lineHeight: 1.3,
            }}>{m.description}</span>
          </button>
        );
      })}
    </div>
  );
}
