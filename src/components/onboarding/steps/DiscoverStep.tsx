import { useEffect, useState } from "react";
import { Button, Alert } from "@bonobo/ui";
import { useProbeAll } from "../../../hooks/onboarding/useProbeAll.js";
import { useHosts } from "../../../hooks/hosts/useHosts.js";
import { useCapabilityRegistry } from "../../../hooks/onboarding/useCapabilityRegistry.js";
import { serviceKey } from "../machine.js";
import type { StepProps } from "../types.js";
import type { Step } from "../machine.js";
import type { HostService, ServiceProbeResult } from "../../../types/capabilities.js";
import classes from "./DiscoverStep.module.css";

export function DiscoverStep({
  state,
  dispatch,
}: StepProps<Extract<Step, { kind: "discover" }>>) {
  const { probe } = useProbeAll();
  const { createDraft } = useHosts();
  const { providerMeta } = useCapabilityRegistry();
  const [showUnreachable, setShowUnreachable] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Kick off the probe on mount (and on every fresh discover entry)
  useEffect(() => {
    if (!state.probing) return;
    void probe(state.hostname)
      .then((results) =>
        dispatch({
          type: "PROBE_COMPLETE",
          hostname: state.hostname,
          requestId: state.requestId,
          results,
        }),
      )
      .catch((e) => setError(`Probe failed: ${(e as Error).message}`));
  }, [state.probing, state.hostname, state.requestId, probe, dispatch]);

  const reachable = state.results.filter((r) => r.result?.ok);
  const unreachable = state.results.filter((r) => !r.result?.ok);

  function toggleService(key: string, on: boolean) {
    dispatch({ type: "TOGGLE_SERVICE", key, on });
  }

  async function commit() {
    setCommitting(true);
    setError(null);
    try {
      const services: HostService[] = state.results
        .filter((r) => state.enabledKeys.has(serviceKey(r.providerId, r.port)))
        .map((r) => ({
          providerId: r.providerId,
          port: r.port,
          enabled: true,
          auth: null,
        }));
      const host = await createDraft({
        label: state.hostname,
        hostname: state.hostname,
        services,
      });
      dispatch({ type: "HOST_COMMITTED", hostId: host.id });
    } catch (e) {
      setError(`Failed to add host: ${(e as Error).message}`);
    } finally {
      setCommitting(false);
    }
  }

  function renderRow(r: ServiceProbeResult) {
    const key = serviceKey(r.providerId, r.port);
    const reachableOk = !!r.result?.ok;
    const pmeta = providerMeta(r.providerId);
    const Icon = pmeta.icon;
    return (
      <li key={key} className={classes.row}>
        <label className={classes.label} title={pmeta.description || undefined}>
          <input
            type="checkbox"
            checked={state.enabledKeys.has(key)}
            disabled={!reachableOk}
            onChange={(e) => toggleService(key, e.currentTarget.checked)}
            aria-label={`${pmeta.label} ${r.port}`}
          />
          <Icon size={18} className={classes.providerIcon} aria-hidden />
          <span className={classes.provider}>{pmeta.label}</span>
          <span className={classes.port}>:{r.port}</span>
          <span className={reachableOk ? classes.ok : classes.offline}>
            {reachableOk ? `ok (${r.latencyMs}ms)` : r.error ?? "offline"}
          </span>
        </label>
      </li>
    );
  }

  return (
    <div className={classes.body}>
      <h2>Services on {state.hostname}</h2>
      {state.probing && reachable.length === 0 && (
        <p className={classes.status}>Probing...</p>
      )}
      <ul className={classes.list}>{reachable.map(renderRow)}</ul>

      {unreachable.length > 0 && (
        <>
          <button
            type="button"
            className={classes.toggle}
            onClick={() => setShowUnreachable((v) => !v)}
          >
            {showUnreachable
              ? `Hide ${unreachable.length} unreachable`
              : `Show ${unreachable.length} unreachable`}
          </button>
          {showUnreachable && <ul className={classes.list}>{unreachable.map(renderRow)}</ul>}
        </>
      )}

      {error && <Alert color="red">{error}</Alert>}

      <div className={classes.actions}>
        <Button variant="subtle" onClick={() => dispatch({ type: "BACK" })}>
          Back
        </Button>
        <Button
          onClick={commit}
          disabled={committing || state.probing || state.enabledKeys.size === 0}
        >
          {committing ? "Adding host..." : "Next"}
        </Button>
      </div>
    </div>
  );
}
