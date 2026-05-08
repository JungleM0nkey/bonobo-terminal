import type { ServerWebSocket } from "bun";
import { ptyManager, GLOBAL_SESSION_KEY } from "../services/ptyManager.js";
import { getLocalDistro, detectDistroFromText } from "../services/distroDetector.js";
import { DIM, CYAN, RESET } from "../utils/ansi.js";
import { osc633Frames } from "../utils/osc633.js";
import { createLogger } from "../utils/logger.js";
import { getErrorMessage } from "../utils/errorMessage.js";

const log = createLogger("terminal");

export interface TerminalWSData {
  convId: string;
}

/** Per-connection state stored outside the WS object via WeakMap */
interface TerminalConnectionState {
  unsubscribe?: () => void;
  timers?: {
    detect: ReturnType<typeof setTimeout> | null;
    probe: ReturnType<typeof setTimeout> | null;
    drain: ReturnType<typeof setTimeout> | null;
  };
}

const connectionState = new WeakMap<ServerWebSocket<TerminalWSData>, TerminalConnectionState>();

/**
 * Open-WS reference count for the global session. Multiple tabs all map to
 * the same `__global__` key, and we don't want the first tab to close to
 * tear down the PTY out from under the others. The session is destroyed
 * only when the last connection drops. Per-conv sessions don't need this —
 * they intentionally outlive WS disconnects so a reopened chat sees its
 * scrollback again.
 */
let globalRefCount = 0;

/** Helper to get or create connection state */
function getState(ws: ServerWebSocket<TerminalWSData>): TerminalConnectionState {
  let state = connectionState.get(ws);
  if (!state) {
    state = {};
    connectionState.set(ws, state);
  }
  return state;
}

/** Control message prefix — \x00 distinguishes from raw PTY data */
const CTRL_PREFIX = "\x00";

function sendControl(ws: ServerWebSocket<TerminalWSData>, msg: object): void {
  try {
    ws.send(CTRL_PREFIX + JSON.stringify(msg));
  } catch (err) {
    log.warn(`terminal write failed: ${getErrorMessage(err)}`);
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

  if (convId === GLOBAL_SESSION_KEY) globalRefCount++;

  // Send local distro on connect
  const localDistro = getLocalDistro();
  sendControl(ws, { type: "distro", id: localDistro });

  // Welcome banner for new sessions (only if scrollback is empty). The chat
  // hint is suppressed for the standalone global terminal — that mode is
  // user-driven, not an AI runner, so the prompt is simply itself.
  if (session.scrollback.length === 0) {
    const isGlobal = convId === GLOBAL_SESSION_KEY;
    const banner = isGlobal
      ? `${DIM}Bonobo Terminal${RESET}\r\n\r\n`
      : [
          `${DIM}Bonobo Terminal${RESET}`,
          ``,
          `${DIM}The AI assistant can run commands here.${RESET}`,
          `${DIM}Try: ${CYAN}"check disk space"${DIM} or ${CYAN}"show running processes"${RESET}`,
          ``,
        ].join("\r\n");
    ptyManager.writeOutput(convId, banner);
  }

  // Distro detection state
  let recentOutput = "";
  let currentDistro = localDistro;
  let inSSH = false;
  const timers = { detect: null as ReturnType<typeof setTimeout> | null, probe: null as ReturnType<typeof setTimeout> | null, drain: null as ReturnType<typeof setTimeout> | null };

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
          timers.drain = setTimeout(() => {
            buffered = 0;
            paused = false;
            timers.drain = null;
          }, 50);
        }
      }
    } catch (err) {
      log.warn(`terminal write failed: ${getErrorMessage(err)}`);
    }

    // Accumulate for distro detection (keep last 4KB, scan last 2KB)
    recentOutput += data;
    if (recentOutput.length > 4000) {
      recentOutput = recentOutput.slice(-2000);
    }

    // Debounced distro detection (every 1.5s)
    if (timers.detect) clearTimeout(timers.detect);
    timers.detect = setTimeout(() => {
      // Strip ANSI codes for cleaner regex matching
      const tail = recentOutput.slice(-2000).replace(ANSI_RE, "");

      // 1. Check for SSH exit — revert to local distro
      if (inSSH && SSH_EXIT.test(tail.slice(-500))) {
        inSSH = false;
        if (timers.probe) clearTimeout(timers.probe);
        timers.probe = null;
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
        if (timers.probe) clearTimeout(timers.probe);
        timers.probe = setTimeout(() => {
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

  // Store refs for cleanup via WeakMap (auto-GC when ws is collected)
  const state = getState(ws);
  state.unsubscribe = unsubscribe;
  state.timers = timers;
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
      // Run-block: chat-side "Run in terminal" sends a typed event so the
      // server can wrap the run in OSC 633 frames (the shell integration's
      // PROMPT_COMMAND emits the closing D frame). The wrapper makes the
      // command appear as a tracked tool block in the renderer.
      //
      // Sanitization: chat-launched cmds must NOT contain newlines, carriage
      // returns, or Ctrl-C — those would inject multi-line / interrupt that
      // bypasses the chat-side preview and the user's mental model of "I'm
      // sending one command".
      if (parsed.type === "run:block" && typeof parsed.cmd === "string") {
        const raw = parsed.cmd as string;
        if (raw.length > 8192) return;
        const cmd = raw.replace(/[\r\n\x03]/g, "");
        if (cmd.length === 0) return;
        const blockId =
          typeof parsed.blockId === "string" && parsed.blockId.length > 0
            ? parsed.blockId
            : `run-${Date.now().toString(36)}`;
        ptyManager.writeOutput(
          convId,
          osc633Frames.toolStart(blockId, "run-block", cmd),
        );
        ptyManager.write(convId, `${cmd}\r`);
        return;
      }
    } catch { /* expected: not JSON, raw terminal input */ }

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
  const { convId } = ws.data;
  const state = connectionState.get(ws);
  if (state?.unsubscribe) state.unsubscribe();
  const t = state?.timers;
  if (t?.detect) clearTimeout(t.detect);
  if (t?.probe) clearTimeout(t.probe);
  if (t?.drain) clearTimeout(t.drain);
  connectionState.delete(ws);
  // Per-conversation PTYs persist (user may reopen the same chat). The
  // global session is fresh-per-WS — no conversation owns it, so leaving it
  // running would just leak shells across reloads. With multiple tabs open
  // on the no-conv view, refcount ensures we only destroy after the last
  // tab closes; otherwise the first close would yank the PTY out from
  // under siblings still using it.
  if (convId === GLOBAL_SESSION_KEY) {
    globalRefCount = Math.max(0, globalRefCount - 1);
    if (globalRefCount === 0) {
      ptyManager.destroySession(convId);
    }
  }
}

/** @internal — test-only inspection of the refcount. */
export function _getGlobalRefCountForTest(): number {
  return globalRefCount;
}
