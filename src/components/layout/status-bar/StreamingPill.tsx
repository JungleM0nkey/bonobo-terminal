import { useUIStore } from "../../../stores/uiStore.js";
import { StatusPill } from "./StatusPill";

export function StreamingPill() {
  const isStreaming = useUIStore((s) => s.streamingConversations.size > 0);
  if (!isStreaming) return null;
  return <StatusPill color="green">streaming</StatusPill>;
}
