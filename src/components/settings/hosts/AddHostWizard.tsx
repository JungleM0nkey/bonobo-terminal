/**
 * AddHostWizard — the primary onboarding flow surfaced from the Hosts
 * settings tab. Three steps in a single component:
 *
 *   1. Identity        — label + hostname
 *   2. Probe & Pick    — auto-probes default ports for every registered
 *                        provider; operator toggles which services to
 *                        enable on the new host
 *   3. Done            — Phase D v1 defers binding picker to the
 *                        Capabilities tab; the wizard's job is host
 *                        creation + service discovery
 *
 * The host is committed to the backend on Step 2 → 3. Step 3 is informational;
 * "Back" from Step 3 is allowed but doesn't unwind the create. Bindings
 * are managed separately via `<CapabilitiesPanel>` (PD-10) so the wizard
 * stays focused.
 *
 * No `@mantine/core` dependency — the project ships `@bonobo/ui` only, so
 * Stepper visuals are rolled inline as CSS-styled divs and the per-service
 * checkboxes are native `<input type="checkbox">` wrapped in styled labels.
 *
 * Backend contracts:
 *   POST /api/hosts/probe    (drives Step 2; via `useProbe`)
 *   POST /api/hosts          (commits the draft; via `useHosts.createDraft`)
 */
import { useCallback, useState } from "react";
import { Button, TextInput } from "@bonobo/ui";
import { useHosts } from "../../../hooks/hosts/useHosts.js";
import { useProbe } from "../../../hooks/hosts/useProbe.js";
import type {
  HostService,
  ServiceProbeResult,
} from "../../../types/capabilities.js";
import classes from "./AddHostWizard.module.css";

/**
 * Default services to probe on a freshly-added host. The wizard expands
 * this list when the operator clicks "+ Custom port". Add new entries
 * here when a new provider ships in `services/providers/`.
 */
const DEFAULT_PROVIDER_PORTS: ReadonlyArray<{
  providerId: string;
  port: number;
}> = [
  { providerId: "ollama", port: 11434 },
  { providerId: "openai-compat", port: 443 },
];

const PROVIDER_OPTIONS = DEFAULT_PROVIDER_PORTS.map((p) => p.providerId);

interface AddHostWizardProps {
  onClose: () => void;
  onComplete: (hostId: string) => void;
}

function serviceKey(providerId: string, port: number): string {
  return `${providerId}:${port}`;
}

function formatProbeStatus(r: ServiceProbeResult): string {
  if (r.result?.ok) {
    const discoveredCount = r.result.discovered
      ? Object.keys(r.result.discovered).length
      : 0;
    if (discoveredCount > 0) {
      // e.g. `{ models: [...] }` — show the count if the provider reports one
      const models = (r.result.discovered as { models?: unknown[] }).models;
      if (Array.isArray(models)) {
        return `${models.length} model${models.length === 1 ? "" : "s"} discovered`;
      }
    }
    return `ok (${r.latencyMs}ms)`;
  }
  return r.error ?? "offline";
}

export function AddHostWizard({ onClose, onComplete }: AddHostWizardProps) {
  const [step, setStep] = useState<0 | 1 | 2>(0);
  const [label, setLabel] = useState("");
  const [hostname, setHostname] = useState("");
  const [probeResults, setProbeResults] = useState<ServiceProbeResult[]>([]);
  const [enabledServices, setEnabledServices] = useState<Set<string>>(
    new Set(),
  );
  const [hostId, setHostId] = useState<string | null>(null);
  const [committing, setCommitting] = useState(false);
  const [commitError, setCommitError] = useState<string | null>(null);

  // Custom-port row state (Step 2)
  const [customProvider, setCustomProvider] = useState(PROVIDER_OPTIONS[0] ?? "ollama");
  const [customPort, setCustomPort] = useState("");
  const [addingCustom, setAddingCustom] = useState(false);

  const { createDraft } = useHosts();
  const { probe, running: probing } = useProbe();

  // === Step 1 → 2: probe ===
  const onNextFromStep1 = useCallback(async () => {
    if (!hostname.trim()) return;
    setStep(1);
    try {
      const results = await probe({
        label: label || hostname,
        hostname,
        services: DEFAULT_PROVIDER_PORTS.map((p) => ({
          providerId: p.providerId,
          port: p.port,
          enabled: true,
          auth: null,
        })),
      });
      setProbeResults(results);
      // Pre-select every reachable service so the operator's "Next" click
      // confirms a sensible default instead of forcing them to re-check
      // each box.
      const ok = new Set<string>();
      for (const r of results) {
        if (r.result?.ok) ok.add(serviceKey(r.providerId, r.port));
      }
      setEnabledServices(ok);
    } catch (err) {
      console.error("[AddHostWizard] probe failed:", err);
      setCommitError((err as Error).message);
    }
  }, [label, hostname, probe]);

  // === Step 2: add custom port ===
  const onAddCustomPort = useCallback(async () => {
    const port = Number(customPort);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return;
    const key = serviceKey(customProvider, port);
    // Don't double-add — if this provider/port is already in the list,
    // just enable it.
    if (probeResults.some((r) => serviceKey(r.providerId, r.port) === key)) {
      setEnabledServices((prev) => new Set(prev).add(key));
      setCustomPort("");
      return;
    }
    setAddingCustom(true);
    try {
      const results = await probe({
        label: label || hostname,
        hostname,
        services: [
          {
            providerId: customProvider,
            port,
            enabled: true,
            auth: null,
          },
        ],
      });
      // Append (don't replace) so prior probe data persists.
      setProbeResults((prev) => [...prev, ...results]);
      setEnabledServices((prev) => new Set(prev).add(key));
      setCustomPort("");
    } catch (err) {
      console.error("[AddHostWizard] custom-probe failed:", err);
    } finally {
      setAddingCustom(false);
    }
  }, [customProvider, customPort, probeResults, label, hostname, probe]);

  // === Step 2 → 3: commit host ===
  const onNextFromStep2 = useCallback(async () => {
    setCommitting(true);
    setCommitError(null);
    try {
      const services: HostService[] = probeResults
        .filter((r) =>
          enabledServices.has(serviceKey(r.providerId, r.port)),
        )
        .map((r) => ({
          providerId: r.providerId,
          port: r.port,
          enabled: true,
          auth: null,
        }));
      const host = await createDraft({
        label: label || hostname,
        hostname,
        services,
      });
      setHostId(host.id);
      setStep(2);
    } catch (err) {
      console.error("[AddHostWizard] create failed:", err);
      setCommitError((err as Error).message);
    } finally {
      setCommitting(false);
    }
  }, [probeResults, enabledServices, label, hostname, createDraft]);

  // === Step 3 → Done ===
  const onDone = useCallback(() => {
    if (hostId) onComplete(hostId);
    onClose();
  }, [hostId, onClose, onComplete]);

  function toggleService(key: string, on: boolean) {
    setEnabledServices((prev) => {
      const next = new Set(prev);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  return (
    <div className={classes.wizard}>
      {/* Step indicator. Rolled inline since @bonobo/ui doesn't export a
          Stepper and the project no longer depends on @mantine/core. */}
      <ol className={classes.steps} aria-label="Add-host steps">
        {(["Identity", "Probe & Pick", "Done"] as const).map((title, i) => {
          const state =
            i === step ? "active" : i < step ? "complete" : "pending";
          return (
            <li key={title} className={`${classes.step} ${classes[state]}`}>
              <span className={classes.stepNum}>{i + 1}</span>
              <span className={classes.stepLabel}>{title}</span>
            </li>
          );
        })}
      </ol>

      {step === 0 && (
        <div className={classes.body}>
          <TextInput
            label="Label"
            value={label}
            onChange={(e) => setLabel(e.currentTarget.value)}
            placeholder="NAS, Inference Server"
          />
          <TextInput
            label="Hostname"
            value={hostname}
            onChange={(e) => setHostname(e.currentTarget.value)}
            placeholder="192.168.1.50 or nas.local"
          />
          <div className={classes.actions}>
            <Button onClick={onClose} variant="subtle">
              Cancel
            </Button>
            <Button onClick={onNextFromStep1} disabled={!hostname.trim()}>
              Next →
            </Button>
          </div>
        </div>
      )}

      {step === 1 && (
        <div className={classes.body}>
          {probing && probeResults.length === 0 ? (
            <p className={classes.statusLine}>
              Probing {hostname}…
            </p>
          ) : (
            <>
              <p className={classes.statusLine}>Discovered services:</p>
              <ul className={classes.serviceList}>
                {probeResults.map((r) => {
                  const key = serviceKey(r.providerId, r.port);
                  const reachable = !!r.result?.ok;
                  return (
                    <li key={key} className={classes.serviceRow}>
                      <label className={classes.serviceLabel}>
                        <input
                          type="checkbox"
                          checked={enabledServices.has(key)}
                          onChange={(e) =>
                            toggleService(key, e.currentTarget.checked)
                          }
                        />
                        <span className={classes.providerName}>
                          {r.providerId}
                        </span>
                        <span className={classes.portTag}>:{r.port}</span>
                        <span
                          className={
                            reachable ? classes.ok : classes.offline
                          }
                        >
                          {formatProbeStatus(r)}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>

              {/* Custom-port row — append additional services beyond the
                  defaults probed on entry. */}
              <div className={classes.customRow}>
                <select
                  className={classes.providerSelect}
                  value={customProvider}
                  onChange={(e) => setCustomProvider(e.currentTarget.value)}
                  aria-label="Provider"
                >
                  {PROVIDER_OPTIONS.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
                <TextInput
                  value={customPort}
                  onChange={(e) => setCustomPort(e.currentTarget.value)}
                  placeholder="Port"
                />
                <Button
                  size="xs"
                  variant="subtle"
                  onClick={onAddCustomPort}
                  disabled={
                    addingCustom ||
                    !customPort.trim() ||
                    !Number.isInteger(Number(customPort))
                  }
                >
                  {addingCustom ? "Probing…" : "+ Custom port"}
                </Button>
              </div>

              {commitError && (
                <p className={classes.errorLine}>{commitError}</p>
              )}

              <div className={classes.actions}>
                <Button onClick={() => setStep(0)} variant="subtle">
                  ← Back
                </Button>
                <Button
                  onClick={onNextFromStep2}
                  disabled={
                    committing ||
                    enabledServices.size === 0 ||
                    probing
                  }
                >
                  {committing ? "Saving…" : "Next →"}
                </Button>
              </div>
            </>
          )}
        </div>
      )}

      {step === 2 && (
        <div className={classes.body}>
          <p className={classes.statusLine}>
            Host added. You can bind it to capabilities (vision, summarize,
            embeddings, …) from the <strong>Capabilities</strong> tab.
            Bindings live on the capability, not the host — so a single
            host can power multiple capabilities at once.
          </p>
          <div className={classes.actions}>
            <Button onClick={() => setStep(1)} variant="subtle">
              ← Back
            </Button>
            <Button onClick={onDone}>Done</Button>
          </div>
        </div>
      )}
    </div>
  );
}
