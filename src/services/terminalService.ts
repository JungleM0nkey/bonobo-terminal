import { wsUrl, getAuthToken } from "./api";

/**
 * Reserved session key for the standalone "no conversation" terminal. Must
 * match the server constant in `server/src/services/ptyManager.ts`.
 */
export const GLOBAL_SESSION_KEY = "__global__";

/** Control message prefix from server */
const CTRL_PREFIX = "\x00";
/** Bound on the pre-OPEN send queue. If the connection never opens (auth
 *  failure / network down) we don't want resize/run-block calls to grow the
 *  queue forever. Older messages are dropped to make room. */
const MAX_PENDING = 256;

export interface TerminalControlMessage {
  type: string;
  [key: string]: unknown;
}

export class TerminalWS {
  private ws: WebSocket | null = null;
  private onDataCallback: ((data: string) => void) | null = null;
  private onCloseCallback: (() => void) | null = null;
  private onControlCallback: ((msg: TerminalControlMessage) => void) | null = null;
  private intentionalClose = false;
  /** Sends issued before OPEN are queued and flushed in onopen (after auth). */
  private pending: string[] = [];
  private isOpen = false;

  connect(conversationId: string) {
    const url = wsUrl(`/ws/terminal/${conversationId}`);
    this.ws = new WebSocket(url);

    this.ws.onopen = () => {
      this.isOpen = true;
      const token = getAuthToken();
      if (token) {
        this.ws?.send(JSON.stringify({ type: "auth", token }));
      }
      while (this.pending.length > 0) {
        const data = this.pending.shift()!;
        this.ws?.send(data);
      }
    };

    this.ws.onmessage = (event) => {
      const raw = typeof event.data === "string" ? event.data : "";

      // Check for control message prefix
      if (raw.startsWith(CTRL_PREFIX)) {
        try {
          const msg = JSON.parse(raw.slice(1)) as TerminalControlMessage;
          this.onControlCallback?.(msg);
        } catch (e) {
          console.debug("[terminalService] malformed control message:", e);
        }
        return;
      }

      this.onDataCallback?.(raw);
    };

    this.ws.onclose = () => {
      if (!this.intentionalClose) {
        this.onCloseCallback?.();
      }
    };

    this.ws.onerror = () => {
      // Don't log errors from intentional closes (React StrictMode teardown)
      if (!this.intentionalClose) {
        console.error("Terminal WebSocket error");
      }
    };
  }

  send(data: string) {
    if (this.isOpen && this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(data);
    } else {
      this.enqueue(data);
    }
  }

  resize(cols: number, rows: number) {
    const msg = JSON.stringify({ type: "resize", cols, rows });
    if (this.isOpen && this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(msg);
    } else {
      this.enqueueResize(msg);
    }
  }

  /**
   * "Run in terminal" — typed event so the server wraps the command in OSC 633
   * frames. The shell integration's PROMPT_COMMAND emits the closing D frame
   * automatically, producing a tracked tool block in the renderer.
   */
  runBlock(cmd: string, blockId: string) {
    const msg = JSON.stringify({ type: "run:block", cmd, blockId });
    if (this.isOpen && this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(msg);
    } else {
      this.enqueue(msg);
    }
  }

  /** Bounded enqueue — drops oldest non-resize when over cap. */
  private enqueue(data: string): void {
    this.pending.push(data);
    if (this.pending.length > MAX_PENDING) this.pending.shift();
  }

  /** Resize messages dedupe — only the latest dimensions matter. */
  private enqueueResize(msg: string): void {
    // Drop any earlier resize; we only need the latest before flush.
    for (let i = this.pending.length - 1; i >= 0; i--) {
      if (this.pending[i]!.startsWith('{"type":"resize"')) {
        this.pending.splice(i, 1);
      }
    }
    this.enqueue(msg);
  }

  onData(callback: (data: string) => void) {
    this.onDataCallback = callback;
  }

  onClose(callback: () => void) {
    this.onCloseCallback = callback;
  }

  onControl(callback: (msg: TerminalControlMessage) => void) {
    this.onControlCallback = callback;
  }

  disconnect() {
    this.intentionalClose = true;
    this.isOpen = false;
    this.pending = [];
    if (this.ws) {
      if (this.ws.readyState === WebSocket.OPEN) {
        this.ws.close();
      } else if (this.ws.readyState === WebSocket.CONNECTING) {
        // Still handshaking — close on open to avoid orphaned connections
        const ws = this.ws;
        ws.onopen = () => ws.close();
      }
    }
    this.ws = null;
  }

  get connected() {
    return this.ws?.readyState === WebSocket.OPEN;
  }
}
