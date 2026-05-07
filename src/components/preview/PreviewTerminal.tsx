import { useMemo } from "react";
import { TerminalView } from "../terminal/Terminal";

/**
 * Standalone preview that mounts the production `<TerminalView>` outside the
 * full AppLayout. Used during the renderer rollout to validate the new
 * @xterm/headless + Canvas2D path end-to-end against the spike-server (which
 * accepts both `/ws/terminal-spike/...` and `/ws/terminal/...` upgrades).
 */
export function PreviewTerminal() {
  const conversationId = useMemo(() => {
    return typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `preview-${Date.now()}`;
  }, []);

  return (
    <div style={{ position: "fixed", inset: 0, background: "#1e1e1e" }}>
      <TerminalView conversationId={conversationId} />
    </div>
  );
}
