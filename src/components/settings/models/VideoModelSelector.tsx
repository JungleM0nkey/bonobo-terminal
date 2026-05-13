import { useEffect, useState, useCallback } from "react";
import { apiFetch, fetchJson } from "../../../services/api.js";
import classes from "./VideoModelSelector.module.css";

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

/**
 * Compact video model picker designed to live as a sub-row under the
 * "Generate Video" entry in the Built-in Tools list. Each model is a small
 * clickable line with a radio-style indicator, label + description, and a
 * right-aligned `speed · vram` meta. Keeps the visual rhythm of the parent
 * ToolRow (9px mono, dimmed muted greys, single-line truncation).
 */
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
    <div className={classes.list} role="radiogroup" aria-label="Video model">
      {state.models.map((m) => {
        const isActive = m.id === state.activeModelId;
        return (
          <button
            key={m.id}
            type="button"
            role="radio"
            aria-checked={isActive}
            className={classes.row}
            data-active={isActive || undefined}
            disabled={switching && !isActive}
            onClick={() => handleSelect(m.id)}
          >
            <span className={classes.radio} aria-hidden="true">
              <span className={classes.radioDot} data-active={isActive || undefined} />
            </span>
            <span className={classes.labelCol}>
              <span className={classes.label}>{m.label}</span>
              <span className={classes.description}>{m.description}</span>
            </span>
            <span className={classes.meta}>
              <span>{m.speed}</span>
              <span className={classes.metaSep}>·</span>
              <span>{m.vram}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
