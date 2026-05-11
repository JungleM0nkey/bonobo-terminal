import { useMelmboxStatus } from "../../../hooks/models/useMelmboxStatus";
import { useUIStore } from "../../../stores/uiStore.js";
import { StatusPill } from "./StatusPill";

export function SmartCtxPill() {
  // Hook subscribes to melmbox availability and writes into the UI store.
  // We render based on the store value to stay in sync with other consumers.
  useMelmboxStatus();
  const melmboxOnline = useUIStore((s) => s.melmboxOnline);
  const presetIsRemote = useUIStore((s) => s.presetIsRemote);
  if (presetIsRemote) return null;
  if (melmboxOnline === null) return null;
  return (
    <StatusPill
      color={melmboxOnline ? "teal" : "gray"}
      tooltip={melmboxOnline
        ? "Smart context: active (embeddings + summarizer)"
        : "Smart context: offline (basic trimming)"}
    >
      smart-ctx
    </StatusPill>
  );
}
