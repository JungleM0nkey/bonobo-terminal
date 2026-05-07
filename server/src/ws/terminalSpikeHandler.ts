import type { ServerWebSocket } from "bun";
import { ptyManagerSpike } from "../services/ptyManagerSpike.js";
import { createLogger } from "../utils/logger.js";
import { getErrorMessage } from "../utils/errorMessage.js";
import type { TerminalWSData } from "./terminalHandler.js";

const log = createLogger("terminal-spike");

export type { TerminalWSData };

const unsubscribers = new WeakMap<ServerWebSocket<TerminalWSData>, () => void>();

/**
 * Spike: minimal byte pipe between xterm.js and bun-pty.
 * No banner, no distro detection, no control messages.
 */
export function handleTerminalSpikeOpen(ws: ServerWebSocket<TerminalWSData>): void {
  const { convId } = ws.data;

  let session = ptyManagerSpike.getSession(convId);
  if (!session) {
    session = ptyManagerSpike.createSession(convId);
  }

  const unsubscribe = ptyManagerSpike.onData(convId, (data) => {
    try {
      ws.send(data);
    } catch (err) {
      log.warn(`spike send failed: ${getErrorMessage(err)}`);
    }
  });

  unsubscribers.set(ws, unsubscribe);
}

export function handleTerminalSpikeMessage(
  ws: ServerWebSocket<TerminalWSData>,
  message: string | ArrayBuffer,
): void {
  const { convId } = ws.data;

  if (typeof message === "string") {
    try {
      const parsed = JSON.parse(message);
      if (parsed.type === "resize" && parsed.cols && parsed.rows) {
        ptyManagerSpike.resize(convId, parsed.cols, parsed.rows);
        return;
      }
    } catch { /* not JSON, raw input */ }
    ptyManagerSpike.write(convId, message);
  } else {
    ptyManagerSpike.write(convId, new TextDecoder().decode(message));
  }
}

export function handleTerminalSpikeClose(ws: ServerWebSocket<TerminalWSData>): void {
  const unsub = unsubscribers.get(ws);
  if (unsub) unsub();
  unsubscribers.delete(ws);
  // Do NOT destroy the session — matches existing terminalHandler pattern.
}
