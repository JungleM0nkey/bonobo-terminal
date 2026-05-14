import { useUIStore } from "../../../stores/uiStore.js";
import { StatusPill } from "./StatusPill";

export function StreamingPill() {
  const isStreaming = useUIStore((s) => s.streamingConversations.size > 0);
  // The most-recent warn across all streaming conversations. Soft → "slow",
  // hard → "stalled". Mirrors the server-side three-tier ladder (Phase B,
  // 2026-05-13). Cleared automatically when setStreaming(_, false) runs.
  const worstWarn = useUIStore((s) => {
    let worst: { tier: "soft" | "hard"; transport: boolean } | null = null;
    for (const w of s.streamWarnByConv.values()) {
      if (!worst || (w.tier === "hard" && worst.tier === "soft")) {
        worst = { tier: w.tier, transport: w.transport };
      }
    }
    return worst;
  });
  if (!isStreaming) return null;
  if (worstWarn?.tier === "hard") {
    return (
      <StatusPill color="red">
        {worstWarn.transport ? "transport stalled" : "provider stalled"}
      </StatusPill>
    );
  }
  if (worstWarn?.tier === "soft") {
    return <StatusPill color="yellow">slow</StatusPill>;
  }
  return <StatusPill color="green">streaming</StatusPill>;
}
