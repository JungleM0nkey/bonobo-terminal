import { wsUrl, getAuthToken } from "./api";

/**
 * WebSocket client for the Phase 0 terminal spike. Mirrors TerminalWS but
 * targets /ws/terminal-spike/:convId, with no control-message channel.
 */
export class TerminalSpikeWS {
  private ws: WebSocket | null = null;
  private onDataCallback: ((data: string) => void) | null = null;
  private onCloseCallback: (() => void) | null = null;
  private intentionalClose = false;
  // Sends issued before OPEN are queued. Auth always goes first via onopen.
  private pending: string[] = [];
  private isOpen = false;

  connect(conversationId: string) {
    const url = wsUrl(`/ws/terminal-spike/${conversationId}`);
    this.ws = new WebSocket(url);

    this.ws.onopen = () => {
      this.isOpen = true;
      const token = getAuthToken();
      if (token) {
        this.ws?.send(JSON.stringify({ type: "auth", token }));
      }
      // Flush any sends that arrived before the socket was OPEN.
      while (this.pending.length > 0) {
        const data = this.pending.shift()!;
        this.ws?.send(data);
      }
    };

    this.ws.onmessage = (event) => {
      const raw = typeof event.data === "string" ? event.data : "";
      this.onDataCallback?.(raw);
    };

    this.ws.onclose = () => {
      if (!this.intentionalClose) {
        this.onCloseCallback?.();
      }
    };

    this.ws.onerror = () => {
      if (!this.intentionalClose) {
        console.error("Terminal spike WebSocket error");
      }
    };
  }

  send(data: string) {
    if (this.isOpen && this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(data);
    } else {
      this.pending.push(data);
    }
  }

  resize(cols: number, rows: number) {
    const msg = JSON.stringify({ type: "resize", cols, rows });
    if (this.isOpen && this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(msg);
    } else {
      this.pending.push(msg);
    }
  }

  onData(callback: (data: string) => void) {
    this.onDataCallback = callback;
  }

  onClose(callback: () => void) {
    this.onCloseCallback = callback;
  }

  disconnect() {
    this.intentionalClose = true;
    this.isOpen = false;
    this.pending = [];
    if (this.ws) {
      if (this.ws.readyState === WebSocket.OPEN) {
        this.ws.close();
      } else if (this.ws.readyState === WebSocket.CONNECTING) {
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
