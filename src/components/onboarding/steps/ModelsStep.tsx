import { useEffect, useState } from "react";
import { Button, Alert } from "@bonobo/ui";
import { useModelGaps } from "../../../hooks/onboarding/useModelGaps.js";
import { useInstallRun } from "../../../hooks/modelPortal/useInstallRun.js";
import { apiFetch } from "../../../services/api.js";
import { gapKey } from "../machine.js";
import type { StepProps } from "../types.js";
import type { Step } from "../machine.js";
import type { ModelGap } from "@bonobo/shared-schemas";
import classes from "./ModelsStep.module.css";

export function ModelsStep({
  state,
  dispatch,
}: StepProps<Extract<Step, { kind: "models" }>>) {
  const { fetch: fetchGaps, loading } = useModelGaps();
  const [topError, setTopError] = useState<string | null>(null);

  useEffect(() => {
    if (state.gaps.length === 0 && state.hostId) {
      void fetchGaps(state.hostId)
        .then((gaps) => dispatch({ type: "GAPS_LOADED", gaps }))
        .catch((e) => setTopError(`Could not load gaps: ${(e as Error).message}`));
    }
  }, [state.gaps.length, state.hostId, fetchGaps, dispatch]);

  async function startInstall(g: ModelGap) {
    if (!g.recommended) return;
    try {
      const res = await apiFetch("/api/install-runs", {
        method: "POST",
        body: JSON.stringify({
          repoId: g.recommended.repoId,
          quantHint: g.recommended.quantHint ?? null,
          capability: g.capability,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { runId: string };
      dispatch({ type: "INSTALL_STARTED", gapKey: gapKey(g), runId: data.runId });
    } catch (e) {
      setTopError(`Install failed: ${(e as Error).message}`);
    }
  }

  const visibleGaps = state.gaps.filter((g) => !state.hiddenGapKeys.has(gapKey(g)));

  return (
    <div className={classes.body}>
      <h2>Recommended models</h2>
      {loading && <p className={classes.status}>Checking…</p>}
      {topError && <Alert color="red">{topError}</Alert>}

      <ul className={classes.list}>
        {visibleGaps.map((g) => (
          <ModelRow
            key={gapKey(g)}
            gap={g}
            runId={state.installRunIds[gapKey(g)]}
            onInstall={() => startInstall(g)}
            onSkip={() => dispatch({ type: "HIDE_GAP", gapKey: gapKey(g) })}
          />
        ))}
      </ul>

      <div className={classes.actions}>
        <Button variant="subtle" onClick={() => dispatch({ type: "BACK" })}>
          Back
        </Button>
        <Button
          onClick={() =>
            dispatch({
              type: "ENTER_STEP",
              step: { kind: "done", hostId: state.hostId, bindingsCount: 0 },
            })
          }
        >
          Continue
        </Button>
      </div>
    </div>
  );
}

function ModelRow({
  gap,
  runId,
  onInstall,
  onSkip,
}: {
  gap: ModelGap;
  runId?: string;
  onInstall: () => void;
  onSkip: () => void;
}) {
  const installRun = useInstallRun(runId ?? null);
  return (
    <li className={classes.row}>
      <div className={classes.headline}>
        <strong>{gap.capability}</strong> needs a model on {gap.providerId}
      </div>
      {gap.recommended && (
        <div className={classes.rec}>
          Recommended: <code>{gap.recommended.repoId}</code> · {gap.recommended.rationale}
        </div>
      )}
      <div className={classes.rowActions}>
        {runId && installRun.run ? (
          <span className={classes.progress}>
            {installRun.run.status ?? "starting"}
            {installRun.bytesTotal
              ? ` · ${Math.round(((installRun.bytesDone ?? 0) / installRun.bytesTotal) * 100)}%`
              : ""}
          </span>
        ) : (
          <>
            <Button size="xs" onClick={onInstall} disabled={!gap.recommended}>
              Install
            </Button>
            <Button size="xs" variant="subtle" onClick={onSkip}>
              Skip this
            </Button>
          </>
        )}
      </div>
    </li>
  );
}
