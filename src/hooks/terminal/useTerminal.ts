import { useEffect, useRef, useCallback, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { WebglAddon } from "@xterm/addon-webgl";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { LigaturesAddon } from "@xterm/addon-ligatures";
import { SearchAddon } from "@xterm/addon-search";
import { ImageAddon } from "xterm-addon-image";
import { TerminalWS } from "../../services/terminalService";
import { useUIStore } from "../../stores/uiStore.js";
import { useSettingsStore } from "../../stores/settingsStore.js";
import { findTerminalTheme } from "../../components/terminal/terminalThemes";
import type { DistroId } from "../../components/terminal/distroIcons";

interface UseTerminalOptions {
  conversationId: string | null;
}

export function useTerminal({ conversationId }: UseTerminalOptions) {
  const terminalRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const searchAddonRef = useRef<SearchAddon | null>(null);
  const wsRef = useRef<TerminalWS | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [detectedDistro, setDetectedDistro] = useState<DistroId | null>(null);

  const attach = useCallback((container: HTMLDivElement | null) => {
    containerRef.current = container;
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !conversationId) return;

    const settingsState = useSettingsStore.getState();
    const initialTheme = findTerminalTheme(settingsState.terminalTheme);

    const term = new Terminal({
      cursorBlink: true,
      fontSize: settingsState.terminalFontSize,
      fontFamily: "'JetBrains Mono', 'Fira Code', 'Cascadia Code', 'MesloLGM Nerd Font Mono', monospace",
      theme: initialTheme.theme,
      allowProposedApi: true,
    });

    const fitAddon = new FitAddon();
    const webLinksAddon = new WebLinksAddon();
    const searchAddon = new SearchAddon();

    term.loadAddon(fitAddon);
    term.loadAddon(webLinksAddon);
    term.loadAddon(searchAddon);
    term.open(container);

    // Style xterm's scrollback scrollbar to match the rest of the app.
    container.querySelector(".xterm-viewport")?.classList.add("bonobo-scrollbar-thin");

    // GPU-accelerated rendering (must load after open)
    try {
      term.loadAddon(new WebglAddon());
    } catch {
      // WebGL2 not available — falls back to canvas renderer
    }

    // Unicode 11 — proper emoji and CJK character widths
    const unicode11 = new Unicode11Addon();
    term.loadAddon(unicode11);
    term.unicode.activeVersion = "11";

    // Font ligatures (JetBrains Mono arrows, operators)
    try {
      term.loadAddon(new LigaturesAddon());
    } catch {
      // Ligatures require font access — degrade silently
    }

    // Inline image rendering (Sixel, iTerm2, Kitty protocols)
    term.loadAddon(new ImageAddon());

    // Delay fit to ensure container is sized
    requestAnimationFrame(() => {
      fitAddon.fit();
    });

    terminalRef.current = term;
    fitAddonRef.current = fitAddon;
    searchAddonRef.current = searchAddon;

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

    // Live theme/font updates from settings
    const unsubStore = useSettingsStore.subscribe((s, prev) => {
      if (s.terminalTheme !== prev.terminalTheme) {
        term.options.theme = findTerminalTheme(s.terminalTheme).theme;
      }
      if (s.terminalFontSize !== prev.terminalFontSize) {
        term.options.fontSize = s.terminalFontSize;
        fitAddon.fit();
      }
    });

    return () => {
      unsubStore();
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      onDataDisposable.dispose();
      ws.disconnect();
      try { term.dispose(); } catch { /* WebglAddon dispose race in StrictMode */ }
      terminalRef.current = null;
      fitAddonRef.current = null;
      searchAddonRef.current = null;
      wsRef.current = null;
      useUIStore.getState().setSendToTerminal(null);
      setDetectedDistro(null);
    };
  }, [conversationId]);

  return { attach, terminalRef, wsRef, detectedDistro, searchAddonRef };
}
