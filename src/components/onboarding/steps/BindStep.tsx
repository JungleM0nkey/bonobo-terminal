import { useEffect, useState } from "react";
import { Button, Alert } from "@bonobo/ui";
import { useBindingSuggestions } from "../../../hooks/onboarding/useBindingSuggestions.js";
import { useCapabilityRegistry } from "../../../hooks/onboarding/useCapabilityRegistry.js";
import { apiFetch } from "../../../services/api.js";
import { suggestionKey } from "../machine.js";
import type { StepProps } from "../types.js";
import type { Step } from "../machine.js";
import type { BindingSuggestion } from "@bonobo/shared-schemas";
import classes from "./BindStep.module.css";

export function BindStep({
  state,
  dispatch,
}: StepProps<Extract<Step, { kind: "bind" }>>) {
  const { fetch: fetchSuggestions, loading } = useBindingSuggestions();
  const { capabilityMeta } = useCapabilityRegistry();
  const [committing, setCommitting] = useState(false);
  const [topError, setTopError] = useState<string | null>(null);

  useEffect(() => {
    if (state.suggestions.length === 0) {
      void fetchSuggestions(state.hostId)
        .then((suggestions) =>
          dispatch({ type: "SUGGESTIONS_LOADED", suggestions }),
        )
        .catch((e) => setTopError(`Could not load suggestions: ${(e as Error).message}`));
    }
  }, [state.hostId, state.suggestions.length, fetchSuggestions, dispatch]);

  async function commit() {
    setCommitting(true);
    setTopError(null);
    const failures: Record<string, string> = {};
    await Promise.allSettled(
      state.suggestions
        .filter((s) => state.accepted.has(suggestionKey(s)))
        .map(async (s: BindingSuggestion) => {
          try {
            const res = await apiFetch(
              `/api/capabilities/${encodeURIComponent(s.capability)}/binding`,
              {
                method: "PUT",
                body: JSON.stringify({
                  hostId: s.hostId,
                  providerId: s.providerId,
                  ...(s.modelHint ? { model: s.modelHint } : {}),
                }),
              },
            );
            if (!res.ok) {
              const body = (await res.json().catch(() => ({}))) as { error?: string };
              failures[suggestionKey(s)] = body.error ?? `HTTP ${res.status}`;
            }
          } catch (e) {
            failures[suggestionKey(s)] = (e as Error).message;
          }
        }),
    );
    setCommitting(false);
    dispatch({ type: "BINDINGS_COMMITTED", failures });
  }

  return (
    <div className={classes.body}>
      <h2>Suggested capability bindings</h2>
      {loading && <p className={classes.status}>Loading suggestions…</p>}
      {topError && <Alert color="red">{topError}</Alert>}

      <ul className={classes.list}>
        {state.suggestions.map((s) => {
          const key = suggestionKey(s);
          const failure = state.failures[key];
          const meta = capabilityMeta(s.capability);
          const Icon = meta.icon;
          return (
            <li key={key} className={classes.row}>
              <label className={classes.label}>
                <input
                  type="checkbox"
                  checked={state.accepted.has(key)}
                  onChange={(e) =>
                    dispatch({
                      type: "TOGGLE_SUGGESTION",
                      key,
                      on: e.currentTarget.checked,
                    })
                  }
                  aria-label={meta.label}
                />
                <Icon size={18} className={classes.icon} aria-hidden />
                <div className={classes.text}>
                  <div className={classes.titleRow}>
                    <span className={classes.cap}>{meta.label}</span>
                    <span className={classes.via}>
                      via {s.providerId}:{s.port}
                    </span>
                  </div>
                  <div className={classes.descRow}>
                    {meta.description && (
                      <span className={classes.desc}>{meta.description}</span>
                    )}
                    {s.modelHint && (
                      <span className={classes.hint}>{s.modelHint}</span>
                    )}
                  </div>
                </div>
              </label>
              {s.currentBinding && (
                <div className={classes.replace}>
                  Currently bound to: <strong>{s.currentBinding.label}</strong> (replace?)
                </div>
              )}
              {failure && <div className={classes.failure}>failed: {failure}</div>}
            </li>
          );
        })}
      </ul>

      <div className={classes.actions}>
        <Button variant="subtle" onClick={() => dispatch({ type: "BACK" })}>
          Back
        </Button>
        <Button onClick={commit} disabled={committing}>
          {committing ? "Binding…" : "Next →"}
        </Button>
      </div>
    </div>
  );
}
