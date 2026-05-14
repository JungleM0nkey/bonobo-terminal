import { useHostHealth } from "../../../hooks/hosts/useHostHealth";
import { useUIStore } from "../../../stores/uiStore.js";
import { StatusPill } from "./StatusPill";

export function SmartCtxPill() {
  // Subscribe to the host-health SSE channel and treat the pill as "online"
  // when any host's service is reporting healthy. The SSE map is empty until
  // the first snapshot arrives — render nothing during that window to match
  // the previous null-state behaviour.
  const health = useHostHealth();
  const presetIsRemote = useUIStore((s) => s.presetIsRemote);
  if (presetIsRemote) return null;
  const hostIds = Object.keys(health);
  if (hostIds.length === 0) return null;
  const anyOnline = hostIds.some((id) =>
    (health[id] ?? []).some((s) => s.ok),
  );
  return (
    <StatusPill
      color={anyOnline ? "teal" : "gray"}
      tooltip={anyOnline
        ? "Smart context: active (embeddings + summarizer)"
        : "Smart context: offline (basic trimming)"}
    >
      smart-ctx
    </StatusPill>
  );
}
