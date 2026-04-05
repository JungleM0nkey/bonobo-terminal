import { useEffect, useRef, useCallback, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { TerminalWS } from "../services/terminalService";
import { useUIStore } from "../stores/uiStore.js";
import type { DistroId } from "../components/terminal/distroIcons";

interface UseTerminalOptions {
  conversationId: string | null;
}

export function useTerminal({ conversationId }: UseTerminalOptions) {
  const terminalRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const wsRef = useRef<TerminalWS | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [detectedDistro, setDetectedDistro] = useState<DistroId | null>(null);

  const attach = useCallback((container: HTMLDivElement | null) => {
    containerRef.current = container;
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !conversationId) return;

    const term = new Terminal({
      cursorBlink: true,
      fontSize: 14,
      fontFamily: "'JetBrains Mono', 'Fira Code', 'Cascadia Code', 'MesloLGM Nerd Font Mono', monospace",
      theme: {
        background: "#1a1b1e",
        foreground: "#c9d1d9",
        cursor: "#c9d1d9",
      },
    });

    const fitAddon = new FitAddon();
    const webLinksAddon = new WebLinksAddon();

    term.loadAddon(fitAddon);
    term.loadAddon(webLinksAddon);
    term.open(container);

    // Delay fit to ensure container is sized
    requestAnimationFrame(() => {
      fitAddon.fit();
    });

    terminalRef.current = term;
    fitAddonRef.current = fitAddon;

    // WebSocket connection
    const ws = new TerminalWS();
    wsRef.current = ws;

    ws.onData((data) => {
      term.write(data);
      // Signal new terminal output for tab activity indicator
      const store = useUIStore.getState();
      if (store.activeRightTab !== "terminal" && !store.terminalHasNewOutput) {
        store.setTerminalHasNewOutput(true);
      }
    });

    ws.onClose(() => {
      term.write("\r\n\x1b[33m[Connection closed]\x1b[0m\r\n");
    });

    // Handle control messages from server
    ws.onControl((msg) => {
      if (msg.type === "distro" && typeof msg.id === "string") {
        setDetectedDistro(msg.id as DistroId);
      }
    });

    ws.connect(conversationId);

    // Expose terminal send to global store so code blocks can "Run in terminal"
    useUIStore.getState().setSendToTerminal((data: string) => ws.send(data));

    // Terminal → WS
    const onDataDisposable = term.onData((data) => {
      ws.send(data);
    });

    // Handle resize (debounced with rAF)
    let rafId = 0;
    const resizeObserver = new ResizeObserver(() => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        // Skip fit when container is hidden (e.g. tab switch → display:none)
        if (container.offsetWidth === 0 || container.offsetHeight === 0) return;
        fitAddon.fit();
        ws.resize(term.cols, term.rows);
      });
    });
    resizeObserver.observe(container);

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      onDataDisposable.dispose();
      ws.disconnect();
      term.dispose();
      terminalRef.current = null;
      fitAddonRef.current = null;
      wsRef.current = null;
      useUIStore.getState().setSendToTerminal(null);
      setDetectedDistro(null);
    };
  }, [conversationId]);

  return { attach, terminalRef, wsRef, detectedDistro };
}
