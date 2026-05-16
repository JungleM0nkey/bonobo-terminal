/**
 * One row per declared capability in `<CapabilitiesPanel>`.
 * Collapsed header shows a status pulse + the current binding label
 * ("host · provider · model" or "Unbound"); expanded body holds the
 * host+provider `<Select>` and a free-form Model `<TextInput>`.
 *
 * Backend compatibility validation (`provider.offers ⊇ capability.requires`)
 * happens in the `useCapabilities.setBinding` thunk — incompatible tuples
 * surface here as the thrown `Error` message from the hook, rendered inline.
 */
import { useCallback, useState } from "react";
import { Select, TextInput } from "@bonobo/ui";
import { useCapabilityRegistry } from "../../../hooks/onboarding/useCapabilityRegistry.js";
import type { BindingDescription, Host } from "../../../types/capabilities.js";
import classes from "./CapabilitiesPanel.module.css";

export interface CapabilityRowProps {
  capability: BindingDescription;
  hosts: Host[];
  onSetBinding: (b: {
    hostId: string;
    providerId: string;
    model?: string;
  }) => Promise<void>;
  onClearBinding: () => Promise<void>;
}

function statusPulseClass(status: BindingDescription["status"]): string {
  switch (status) {
    case "online":
      return classes.online;
    case "stale":
      return classes.stale;
    case "offline":
      return classes.offline;
    case "circuit-open":
      return classes.circuit;
    case "unbound":
    default:
      return classes.unbound;
  }
}

const UNBIND_VALUE = "__unbind__";

export function CapabilityRow({
  capability,
  hosts,
  onSetBinding,
  onClearBinding,
}: CapabilityRowProps) {
  const [expanded, setExpanded] = useState(capability.bound);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { capabilityMeta } = useCapabilityRegistry();
  const meta = capabilityMeta(capability.capability);
  const Icon = meta.icon;

  // Build picker options: every (host, enabled-service) tuple. We don't
  // enforce capability/provider compatibility on the frontend — the
  // backend's PUT /api/capabilities/:cap/binding rejects incompatible
  // pairs with a 400 + human-readable error, which we surface inline.
  const options = hosts.flatMap((host) =>
    host.services
      .filter((s) => s.enabled)
      .map((s) => ({
        value: `${host.id}|${s.providerId}`,
        label: `${host.label} · ${s.providerId}`,
      })),
  );

  const currentValue =
    capability.bound && capability.hostId && capability.providerId
      ? `${capability.hostId}|${capability.providerId}`
      : "";

  const handleSelect = useCallback(
    async (newValue: string | null) => {
      setError(null);
      if (!newValue || newValue === UNBIND_VALUE) {
        if (!capability.bound) return;
        setSaving(true);
        try {
          await onClearBinding();
        } catch (err) {
          setError(err instanceof Error ? err.message : String(err));
        } finally {
          setSaving(false);
        }
        return;
      }
      const [hostId, providerId] = newValue.split("|");
      if (!hostId || !providerId) return;
      setSaving(true);
      try {
        await onSetBinding({ hostId, providerId, model: capability.model });
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setSaving(false);
      }
    },
    [onSetBinding, onClearBinding, capability.model, capability.bound],
  );

  const handleModelChange = useCallback(
    async (model: string) => {
      if (!capability.hostId || !capability.providerId) return;
      setError(null);
      setSaving(true);
      try {
        await onSetBinding({
          hostId: capability.hostId,
          providerId: capability.providerId,
          model: model || undefined,
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setSaving(false);
      }
    },
    [onSetBinding, capability.hostId, capability.providerId],
  );

  const selectData = [
    { value: UNBIND_VALUE, label: "None (unbind)" },
    ...options,
  ];

  const pulseClass = statusPulseClass(capability.status);

  return (
    <div className={classes.row}>
      <button
        type="button"
        className={classes.header}
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
      >
        <span className={`${classes.pulse} ${pulseClass}`} />
        <Icon size={16} className={classes.capIcon} aria-hidden />
        <span className={classes.label}>{meta.label}</span>
        <span className={classes.binding}>
          {capability.bound
            ? `${capability.hostLabel ?? capability.hostId} · ${capability.providerId}${capability.model ? ` · ${capability.model}` : ""}`
            : "Unbound"}
        </span>
      </button>
      {expanded && (
        <div className={classes.body}>
          {meta.description && (
            <div className={classes.description}>{meta.description}</div>
          )}
          <Select
            label="Host · Provider"
            data={selectData}
            value={currentValue || null}
            onChange={handleSelect}
            disabled={saving}
            placeholder="Select host and provider…"
          />
          {capability.bound && (
            <TextInput
              label="Model"
              value={capability.model ?? ""}
              onChange={(e) => handleModelChange(e.currentTarget.value)}
              placeholder="(no model)"
              disabled={saving}
            />
          )}
          {error && <div className={classes.error}>{error}</div>}
        </div>
      )}
    </div>
  );
}
