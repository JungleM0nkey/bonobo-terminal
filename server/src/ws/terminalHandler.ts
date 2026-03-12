import type { ServerWebSocket } from "bun";
import { ptyManager } from "../services/ptyManager.js";
import { getLocalDistro, detectDistroFromText } from "../services/distroDetector.js";

export interface TerminalWSData {
  convId: string;
}

/** Control message prefix — \x00 distinguishes from raw PTY data */
const CTRL_PREFIX = "\x00";

function sendControl(ws: ServerWebSocket<TerminalWSData>, msg: object): void {
  try {
    ws.send(CTRL_PREFIX + JSON.stringify(msg));
  } catch {
    // WS closed
  }
}

/** Strip ANSI escape sequences for cleaner regex matching */
const ANSI_RE = /\x1b\[[0-9;]*[a-zA-Z]|\x1b\].*?(?:\x07|\x1b\\)/g;

/** Detect SSH command being typed */
const SSH_CMD = /\bssh\s+(?:\w+@)?[\w.-]+/;

/** SSH exit patterns */
const SSH_EXIT = /Connection to .+ closed|^logout$|^exit$/m;

/**
 * Handle WebSocket connections for terminal I/O.
 * Bridges xterm.js <-> Bun PTY via WebSocket.
 */
export function handleTerminalOpen(ws: ServerWebSocket<TerminalWSData>): void {
  const { convId } = ws.data;

  // Create PTY session if it doesn't exist
  let session = ptyManager.getSession(convId);
  if (!session) {
    session = ptyManager.createSession(convId);
  }

  // Send local distro on connect
  const localDistro = getLocalDistro();
  sendControl(ws, { type: "distro", id: localDistro });

  // Distro detection state
  let recentOutput = "";
  let currentDistro = localDistro;
  let inSSH = false;
  let detectTimer: ReturnType<typeof setTimeout> | null = null;
  let probeTimer: ReturnType<typeof setTimeout> | null = null;

  // Forward PTY output to WebSocket with backpressure handling
  let buffered = 0;
  const HIGH_WATERMARK = 64 * 1024; // 64KB
  let paused = false;

  const unsubscribe = ptyManager.onData(convId, (data) => {
    try {
      // Drop data while paused to prevent overwhelming the WS
      if (paused) return;

      const sent = ws.send(data);
      if (typeof sent === "number") {
        buffered += sent;
        if (buffered > HIGH_WATERMARK) {
          paused = true;
          // Single drain timer — reset after 50ms
          setTimeout(() => {
            buffered = 0;
            paused = false;
          }, 50);
        }
      }
    } catch {
      // WS closed
    }

    // Accumulate for distro detection (keep last 4KB, scan last 2KB)
    recentOutput += data;
    if (recentOutput.length > 4000) {
      recentOutput = recentOutput.slice(-2000);
    }

    // Debounced distro detection (every 1.5s)
    if (detectTimer) clearTimeout(detectTimer);
    detectTimer = setTimeout(() => {
      // Strip ANSI codes for cleaner regex matching
      const tail = recentOutput.slice(-2000).replace(ANSI_RE, "");

      // 1. Check for SSH exit — revert to local distro
      if (inSSH && SSH_EXIT.test(tail.slice(-500))) {
        inSSH = false;
        if (probeTimer) clearTimeout(probeTimer);
        probeTimer = null;
        if (currentDistro !== localDistro) {
          currentDistro = localDistro;
          sendControl(ws, { type: "distro", id: currentDistro });
        }
        recentOutput = "";
        return;
      }

      // 2. Detect SSH session start (only via SSH_CMD — prompt matching
      //    is unreliable since local prompts look identical to remote ones)
      if (SSH_CMD.test(tail)) {
        inSSH = true;
        // Switch to generic linux immediately
        if (currentDistro === localDistro || currentDistro === "linux") {
          currentDistro = "linux";
          sendControl(ws, { type: "distro", id: currentDistro });
        }

        // (Re)probe remote OS — cancel any pending probe first.
        // Each new SSH command might be to a different host.
        if (probeTimer) clearTimeout(probeTimer);
        probeTimer = setTimeout(() => {
          ptyManager.write(convId, "cat /etc/os-release 2>/dev/null\r");
        }, 3000);
      }

      // 3. Try to identify specific remote distro from MOTD/banners/output
      const detected = detectDistroFromText(tail);
      if (detected && detected !== currentDistro && detected !== localDistro) {
        currentDistro = detected;
        inSSH = true;
        sendControl(ws, { type: "distro", id: currentDistro });
      }
    }, 1500);
  });

  // Store refs for cleanup
  (ws as any).__unsubscribe = unsubscribe;
  (ws as any).__detectTimer = detectTimer;
  (ws as any).__probeTimer = probeTimer;
}

export function handleTerminalMessage(
  ws: ServerWebSocket<TerminalWSData>,
  message: string | ArrayBuffer
): void {
  const { convId } = ws.data;

  if (typeof message === "string") {
    // Check for control messages
    try {
      const parsed = JSON.parse(message);
      if (parsed.type === "resize" && parsed.cols && parsed.rows) {
        ptyManager.resize(convId, parsed.cols, parsed.rows);
        return;
      }
    } catch {
      // Not JSON — raw terminal input
    }

    // Forward keystrokes to PTY
    ptyManager.write(convId, message);
  } else {
    // Binary data — convert and forward
    const text = new TextDecoder().decode(message);
    ptyManager.write(convId, text);
  }
}

export function handleTerminalClose(
  ws: ServerWebSocket<TerminalWSData>
): void {
  const unsubscribe = (ws as any).__unsubscribe;
  if (unsubscribe) unsubscribe();
  const timer = (ws as any).__detectTimer;
  if (timer) clearTimeout(timer);
  const probe = (ws as any).__probeTimer;
  if (probe) clearTimeout(probe);
  // Don't destroy the PTY session — it persists for the conversation
}
