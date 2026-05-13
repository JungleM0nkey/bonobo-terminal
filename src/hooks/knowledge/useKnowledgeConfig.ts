import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "../../services/api.js";
import type {
  KnowledgeConfig,
  KnowledgeDimMismatch,
  KnowledgeProbeResult,
} from "../../types/knowledge.js";
import type { PulseStatus } from "../../components/settings/shared/StatusPulse.js";

/** Section keys this hook recognizes for `setField`. */
type SectionKey = "vectorStore" | "embeddings";

export type SaveError =
  | { kind: "dim_mismatch"; detail: KnowledgeDimMismatch }
  | { kind: "probe_failed"; probe: KnowledgeProbeResult }
  | { kind: "network"; message: string };

export type SaveState = "idle" | "saving" | "saved" | "error";

export interface UseKnowledgeConfigReturn {
  form: KnowledgeConfig | null;
  loading: boolean;
  /** Initial GET /api/knowledge/config failure. Separate from `saveError`
   *  so the panel can render distinct recovery UI ("retry load" vs.
   *  "rollback save"). */
  loadError: string | null;
  /** Last server-confirmed config — used by `rollback()`. */
  committed: KnowledgeConfig | null;
  /** Derived per-section status driving the section's pulse. */
  vectorStoreStatus: PulseStatus;
  embeddingsStatus: PulseStatus;
  saveState: SaveState;
  saveError: SaveError | null;
  /** Cached last probe result; surface in the test modal as a starting view. */
  lastProbe: KnowledgeProbeResult | null;

  /** Optimistic local field update — does NOT save. Call `flushSave()` on
   *  blur to persist. Clearing the dim-mismatch banner on model change is
   *  handled here. */
  setField: <S extends SectionKey>(
    section: S,
    key: keyof KnowledgeConfig[S],
    value: KnowledgeConfig[S][keyof KnowledgeConfig[S]],
  ) => void;

  /** Persist current form to the backend. Concurrent calls queue: while a
   *  save is in flight, additional calls are coalesced into a single
   *  tail-save fired with the latest form snapshot after the in-flight
   *  request completes. Never drops edits. */
  flushSave: () => Promise<void>;

  /** Ad-hoc probe without persisting — used by the Test modal. */
  runProbe: (snapshot: KnowledgeConfig) => Promise<KnowledgeProbeResult>;

  /** Discard local edits, restore the last server-confirmed config. */
  rollback: () => void;
}

function probeToStatus(probe: KnowledgeProbeResult | null, key: SectionKey): PulseStatus {
  if (!probe) return "unknown";
  const s = key === "vectorStore" ? probe.vectorStore : probe.embeddings;
  return s.ok ? "connected" : "error";
}

/**
 * Single source of truth for the KB config panel: fetch on mount, optimistic
 * local edits, save-on-blur, derived pulse status, 409 dim-mismatch handling,
 * and rollback. Co-located in `src/hooks/knowledge/` per the project's
 * domain-folder convention.
 */
export function useKnowledgeConfig(): UseKnowledgeConfigReturn {
  const [form, setForm] = useState<KnowledgeConfig | null>(null);
  const [committed, setCommitted] = useState<KnowledgeConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [saveError, setSaveError] = useState<SaveError | null>(null);
  const [lastProbe, setLastProbe] = useState<KnowledgeProbeResult | null>(null);

  // Always-current pointer to the latest form state. Reading from a ref
  // inside `flushSave` avoids the stale closure that a `useCallback`
  // over `[form]` would capture when onChange and onBlur fire back-to-back
  // (the setForm scheduled by onChange hasn't yet re-rendered when onBlur
  // calls flushSave, so a form-deps useCallback would PUT pre-typed data).
  const formRef = useRef<KnowledgeConfig | null>(null);
  useEffect(() => {
    formRef.current = form;
  }, [form]);

  // Track in-flight save + pending follow-up so rapid Tab-through doesn't
  // silently drop edits. Concurrent blurs set `pendingRef`; the current
  // save's finally re-fires flushSave with the latest formRef snapshot.
  const savingRef = useRef(false);
  const pendingRef = useRef(false);

  // Reset `saveState` back to "idle" 2s after a success so the green "saved"
  // chip doesn't linger.
  const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const runProbeInternal = useCallback(
    async (snapshot: KnowledgeConfig): Promise<KnowledgeProbeResult | null> => {
      try {
        const res = await apiFetch("/api/knowledge/config/test", {
          method: "POST",
          body: JSON.stringify(snapshot),
        });
        if (!res.ok) return null;
        return (await res.json()) as KnowledgeProbeResult;
      } catch {
        return null;
      }
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    apiFetch("/api/knowledge/config")
      .then(async (res) => {
        if (!res.ok) throw new Error(`GET /api/knowledge/config → ${res.status}`);
        return res.json() as Promise<KnowledgeConfig>;
      })
      .then((data) => {
        if (cancelled) return;
        setForm(data);
        formRef.current = data;
        setCommitted(data);
        // Initial probe (best-effort) to seed the status pulses.
        runProbeInternal(data).then((probe) => {
          if (!cancelled && probe) setLastProbe(probe);
        });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setLoadError(err instanceof Error ? err.message : "Failed to load config");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
    };
  }, [runProbeInternal]);

  const setField = useCallback(
    <S extends SectionKey>(
      section: S,
      key: keyof KnowledgeConfig[S],
      value: KnowledgeConfig[S][keyof KnowledgeConfig[S]],
    ) => {
      setForm((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          [section]: { ...prev[section], [key]: value },
        };
      });
      // A model/dimension change invalidates a stale dim-mismatch alert.
      // Functional updater avoids capturing `saveError` as a dep, keeping
      // `setField` reference-stable across renders.
      if (section === "embeddings" && (key === "model" || key === "dimensions")) {
        setSaveError((prev) => (prev?.kind === "dim_mismatch" ? null : prev));
      }
    },
    [],
  );

  // `flushSave` is reference-stable (empty deps). The tail-call recursion
  // goes through `flushSaveRef.current` so the closure never has to capture
  // its own identity.
  const flushSaveRef = useRef<() => Promise<void>>(() => Promise.resolve());

  const flushSave = useCallback(async () => {
    const snapshot = formRef.current;
    if (!snapshot) return;
    if (savingRef.current) {
      // Already saving — coalesce. The in-flight save's `finally` re-fires
      // flushSave once with the latest formRef value.
      pendingRef.current = true;
      return;
    }
    savingRef.current = true;
    pendingRef.current = false;
    setSaveState("saving");
    setSaveError(null);

    try {
      const res = await apiFetch("/api/knowledge/config", {
        method: "PUT",
        body: JSON.stringify(snapshot),
      });

      if (res.status === 409) {
        const detail = (await res.json()) as KnowledgeDimMismatch;
        setSaveError({ kind: "dim_mismatch", detail });
        setSaveState("error");
        return;
      }
      if (res.status === 422) {
        const body = (await res.json()) as { error?: string; probe?: KnowledgeProbeResult };
        if (body.probe) {
          setLastProbe(body.probe);
          setSaveError({ kind: "probe_failed", probe: body.probe });
        } else {
          setSaveError({
            kind: "network",
            message: body.error ?? "Probe failed",
          });
        }
        setSaveState("error");
        return;
      }
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setSaveError({
          kind: "network",
          message: body.error ?? `Save failed (${res.status})`,
        });
        setSaveState("error");
        return;
      }

      const body = (await res.json()) as {
        config: KnowledgeConfig;
        probe?: KnowledgeProbeResult;
      };
      setCommitted(body.config);
      setForm(body.config);
      formRef.current = body.config;
      if (body.probe) setLastProbe(body.probe);
      setSaveState("saved");
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
      savedTimerRef.current = setTimeout(() => setSaveState("idle"), 2000);
    } catch (err) {
      setSaveError({
        kind: "network",
        message: err instanceof Error ? err.message : "Save failed",
      });
      setSaveState("error");
    } finally {
      savingRef.current = false;
      // Tail-call: if a blur landed while we were saving, fire one more
      // save with the latest snapshot. Single follow-up — additional
      // blurs that arrived during this save merge into the same flag.
      if (pendingRef.current) {
        pendingRef.current = false;
        void flushSaveRef.current();
      }
    }
  }, []);

  useEffect(() => {
    flushSaveRef.current = flushSave;
  }, [flushSave]);

  const runProbe = useCallback(
    async (snapshot: KnowledgeConfig): Promise<KnowledgeProbeResult> => {
      const res = await apiFetch("/api/knowledge/config/test", {
        method: "POST",
        body: JSON.stringify(snapshot),
      });
      if (!res.ok) {
        throw new Error(`Probe failed (${res.status})`);
      }
      const probe = (await res.json()) as KnowledgeProbeResult;
      setLastProbe(probe);
      return probe;
    },
    [],
  );

  const rollback = useCallback(() => {
    if (!committed) return;
    setForm(committed);
    formRef.current = committed;
    setSaveError(null);
    setSaveState("idle");
  }, [committed]);

  return {
    form,
    loading,
    loadError,
    committed,
    vectorStoreStatus:
      saveError?.kind === "dim_mismatch" ? "error" : probeToStatus(lastProbe, "vectorStore"),
    embeddingsStatus:
      saveError?.kind === "dim_mismatch" ? "error" : probeToStatus(lastProbe, "embeddings"),
    saveState,
    saveError,
    lastProbe,
    setField,
    flushSave,
    runProbe,
    rollback,
  };
}
