import { useCallback, useEffect, useRef, useState } from "react";
import { Terminal as HeadlessTerminal } from "@xterm/headless";
import { TerminalWS } from "../services/terminalService.js";
import { useUIStore } from "../stores/uiStore.js";
import { useSettingsStore } from "../stores/settingsStore.js";
import { findTerminalTheme } from "../components/terminal/terminalThemes.js";
import type { DistroId } from "../components/terminal/distroIcons.js";
import {
  CanvasRenderer,
  BlockOverlay,
  TerminalSearch,
  paletteFromXtermTheme,
  encodeKey,
  encodePaste,
  encodeMouseEvent,
  buttonFromDom,
  buttonFromWheel,
  modifiersFromDom,
  pixelToCell,
  extractSelectionText,
  type Selection,
} from "../components/terminal/renderer/index.js";

interface UseTerminalHeadlessOptions {
  conversationId: string | null;
}

const FONT_FAMILY =
  "'JetBrains Mono', 'Fira Code', 'Cascadia Code', 'MesloLGM Nerd Font Mono', monospace";
const LINE_HEIGHT = 1.2;

export function useTerminalHeadless({ conversationId }: UseTerminalHeadlessOptions) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const termRef = useRef<HeadlessTerminal | null>(null);
  const rendererRef = useRef<CanvasRenderer | null>(null);
  const wsRef = useRef<TerminalWS | null>(null);
  const blockOverlayRef = useRef<BlockOverlay | null>(null);
  const searchRef = useRef<TerminalSearch | null>(null);
  const [detectedDistro, setDetectedDistro] = useState<DistroId | null>(null);

  const attach = useCallback((el: HTMLDivElement | null) => {
    containerRef.current = el;
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !conversationId) return;

    // Build canvas — focusable, no outline.
    const canvas = document.createElement("canvas");
    canvas.tabIndex = 0;
    canvas.style.display = "block";
    canvas.style.outline = "none";
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    container.appendChild(canvas);
    canvasRef.current = canvas;

    // Hidden input for IME composition events. Positioned at the cursor cell
    // each composition start so the OS candidate window appears in the right place.
    const imeInput = document.createElement("textarea");
    imeInput.style.position = "absolute";
    imeInput.style.left = "-9999px";
    imeInput.style.top = "0";
    imeInput.style.width = "1px";
    imeInput.style.height = "1px";
    imeInput.style.opacity = "0";
    imeInput.style.pointerEvents = "none";
    imeInput.setAttribute("autocorrect", "off");
    imeInput.setAttribute("autocapitalize", "off");
    imeInput.setAttribute("spellcheck", "false");
    container.appendChild(imeInput);

    const settings = useSettingsStore.getState();
    const themeRecord = findTerminalTheme(settings.terminalTheme);
    const fontSize = settings.terminalFontSize;

    const term = new HeadlessTerminal({
      cols: 80,
      rows: 24,
      allowProposedApi: true,
      scrollback: 5000,
      cursorBlink: true,
    });
    termRef.current = term;

    const palette = paletteFromXtermTheme(themeRecord.theme);
    const renderer = new CanvasRenderer(canvas, term, palette, {
      fontFamily: FONT_FAMILY,
      fontSize,
      lineHeight: LINE_HEIGHT,
      cursorStyle: "block",
      cursorBlink: true,
    });
    rendererRef.current = renderer;

    const blockOverlay = new BlockOverlay(term);
    blockOverlay.attach();
    blockOverlayRef.current = blockOverlay;
    renderer.blockOverlay = blockOverlay;

    const search = new TerminalSearch(term);
    searchRef.current = search;
    renderer.search = search;

    // ----- WS plumbing -----
    const ws = new TerminalWS();
    wsRef.current = ws;

    ws.onData((data) => {
      term.write(data);
      const store = useUIStore.getState();
      if (store.activeRightTab !== "terminal" && !store.terminalHasNewOutput) {
        store.setTerminalHasNewOutput(true);
      }
    });
    ws.onClose(() => {
      term.write("\r\n\x1b[33m[Connection closed]\x1b[0m\r\n");
    });
    ws.onControl((msg) => {
      if (msg.type === "distro" && typeof msg.id === "string") {
        setDetectedDistro(msg.id as DistroId);
      }
    });
    ws.connect(conversationId);

    const dataDisposable = term.onData((d) => ws.send(d));
    const writeParsedDispose = term.onWriteParsed(() => {
      // Mark current cursor row dirty as a coarse heuristic.
      renderer.markRow(term.buffer.active.cursorY);
      renderer.schedule();
    });
    const cursorDispose = term.onCursorMove(() => {
      renderer.markRow(term.buffer.active.cursorY);
      renderer.schedule();
    });
    const scrollDispose = term.onScroll(() => {
      renderer.markAllDirty();
      renderer.schedule();
    });
    const lineFeedDispose = term.onLineFeed(() => {
      renderer.markAllDirty();
      renderer.schedule();
    });

    // Send-to-terminal API for chat code blocks.
    useUIStore.getState().setSendToTerminal((data: string) => ws.send(data));

    // ----- Initial size & ResizeObserver -----
    const dpr0 = window.devicePixelRatio || 1;
    const initialCss = container.getBoundingClientRect();
    renderer.resizeCanvas(initialCss.width || 800, initialCss.height || 480, dpr0);
    const { cellWidth, cellHeight } = renderer.cellMetrics();
    const initialCols = Math.max(2, Math.floor(canvas.clientWidth / cellWidth));
    const initialRows = Math.max(2, Math.floor(canvas.clientHeight / cellHeight));
    term.resize(initialCols, initialRows);
    ws.resize(initialCols, initialRows);
    renderer.schedule();

    let rafResize = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(rafResize);
      rafResize = requestAnimationFrame(() => {
        if (canvas.clientWidth === 0 || canvas.clientHeight === 0) return;
        const dpr = window.devicePixelRatio || 1;
        renderer.resizeCanvas(canvas.clientWidth, canvas.clientHeight, dpr);
        const { cellWidth: cw, cellHeight: ch } = renderer.cellMetrics();
        const cols = Math.max(2, Math.floor(canvas.clientWidth / cw));
        const rows = Math.max(2, Math.floor(canvas.clientHeight / ch));
        term.resize(cols, rows);
        ws.resize(cols, rows);
        renderer.schedule();
      });
    });
    ro.observe(container);

    // ----- Keyboard -----
    let composing = false;
    const onKeyDown = (e: KeyboardEvent) => {
      if (composing || e.isComposing) return;
      const seq = encodeKey(e, {
        applicationCursorKeys: term.modes.applicationCursorKeysMode === true,
      });
      if (seq !== null) {
        e.preventDefault();
        term.input(seq, true);
      }
    };

    // ----- Paste -----
    const onPaste = (e: ClipboardEvent) => {
      const text = e.clipboardData?.getData("text") ?? "";
      if (!text) return;
      e.preventDefault();
      term.input(encodePaste(text, term.modes.bracketedPasteMode === true), true);
    };

    // ----- Copy on Ctrl/Cmd+C when selection exists -----
    const onCopy = (e: ClipboardEvent) => {
      if (!renderer.selection) return;
      const text = extractSelectionText(renderer.selection, term.cols, (y, sx, ex) => {
        const line = term.buffer.active.getLine(y);
        return line ? line.translateToString(true, sx, ex) : "";
      });
      if (text) {
        e.clipboardData?.setData("text/plain", text);
        e.preventDefault();
      }
    };

    // ----- Mouse -----
    const mouseProto = (): "off" | "x10" | "sgr" => {
      const m = term.modes;
      if (!m.mouseTrackingMode || m.mouseTrackingMode === "none") return "off";
      return m.mouseTrackingMode === "x10" ? "x10" : "sgr";
    };
    // xterm-headless reports DECSET 1000 (button click) as 'vt200'; map to our
    // shorter "click" string so the encoder's move-suppression logic fires.
    const mouseTrack = (): "none" | "click" | "drag" | "any" => {
      const t = term.modes.mouseTrackingMode;
      if (!t || t === "none") return "none";
      if (t === "vt200") return "click";
      return t as "drag" | "any";
    };

    let mouseDown = false;
    /** True when mousedown was reported as a mouse-mode event (so the
     *  matching mouseup must report; suppresses unmatched releases when the
     *  user shift-clicked over an active mouse-mode app). */
    let mouseModePressReported = false;
    let lastMouseCell = { col: -1, row: -1 };

    const onMouseDown = (e: MouseEvent) => {
      canvas.focus();
      const rect = canvas.getBoundingClientRect();
      const { cellWidth: cw, cellHeight: ch } = renderer.cellMetrics();
      const { col, row } = pixelToCell(e, rect, cw, ch, term.cols, term.rows);
      const proto = mouseProto();
      const track = mouseTrack();

      // If the terminal is consuming mouse events, send the report and skip selection.
      if (proto !== "off" && track !== "none" && !e.shiftKey) {
        const seq = encodeMouseEvent(
          {
            col,
            row,
            button: buttonFromDom(e.button),
            modifiers: modifiersFromDom(e),
            kind: "press",
          },
          proto,
          track,
        );
        if (seq) {
          e.preventDefault();
          term.input(seq, true);
          mouseModePressReported = true;
        }
        return;
      }

      // Otherwise begin a selection.
      if (e.button === 0) {
        const bufferY = term.buffer.active.viewportY + row;
        const sel: Selection = { anchor: { col, bufferY }, head: { col, bufferY }, dragging: true };
        renderer.selection = sel;
        renderer.markAllDirty();
        renderer.schedule();
        mouseDown = true;
        lastMouseCell = { col, row };
      }
    };

    const onMouseMove = (e: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      const { cellWidth: cw, cellHeight: ch } = renderer.cellMetrics();
      const { col, row } = pixelToCell(e, rect, cw, ch, term.cols, term.rows);
      if (col === lastMouseCell.col && row === lastMouseCell.row) return;
      lastMouseCell = { col, row };

      const proto = mouseProto();
      const track = mouseTrack();
      if (proto !== "off" && (track === "drag" || track === "any") && !mouseDown) {
        const seq = encodeMouseEvent(
          { col, row, button: 3, modifiers: modifiersFromDom(e), kind: "move" },
          proto,
          track,
        );
        if (seq) term.input(seq, true);
        return;
      }

      if (mouseDown && renderer.selection) {
        const bufferY = term.buffer.active.viewportY + row;
        renderer.selection = {
          ...renderer.selection,
          head: { col, bufferY },
        };
        renderer.markAllDirty();
        renderer.schedule();
      }
    };

    const onMouseUp = (e: MouseEvent) => {
      if (mouseDown) {
        mouseDown = false;
        if (renderer.selection) {
          renderer.selection = { ...renderer.selection, dragging: false };
        }
      }
      // Only emit a release report if the matching press was reported (avoids
      // unmatched mouseup confusing vim/tmux when the user shift-clicked).
      if (mouseModePressReported) {
        mouseModePressReported = false;
        const proto = mouseProto();
        const track = mouseTrack();
        if (proto !== "off" && track !== "none") {
          const rect = canvas.getBoundingClientRect();
          const { cellWidth: cw, cellHeight: ch } = renderer.cellMetrics();
          const { col, row } = pixelToCell(e, rect, cw, ch, term.cols, term.rows);
          const seq = encodeMouseEvent(
            {
              col,
              row,
              button: buttonFromDom(e.button),
              modifiers: modifiersFromDom(e),
              kind: "release",
            },
            proto,
            track,
          );
          if (seq) term.input(seq, true);
        }
      }
    };

    const onWheel = (e: WheelEvent) => {
      const proto = mouseProto();
      const track = mouseTrack();
      const lines = Math.sign(e.deltaY) * 3;

      // In alt-screen apps with no mouse tracking, pass scroll as arrow keys.
      if (term.buffer.active.type === "alternate" && proto === "off") {
        e.preventDefault();
        const seq = e.deltaY > 0 ? "\x1b[B" : "\x1b[A";
        for (let i = 0; i < Math.abs(lines); i++) term.input(seq, true);
        return;
      }

      // Mouse tracking active: encode wheel as button 64/65.
      if (proto !== "off" && track !== "none") {
        const rect = canvas.getBoundingClientRect();
        const { cellWidth: cw, cellHeight: ch } = renderer.cellMetrics();
        const { col, row } = pixelToCell(e, rect, cw, ch, term.cols, term.rows);
        const seq = encodeMouseEvent(
          {
            col,
            row,
            button: buttonFromWheel(e.deltaY),
            modifiers: modifiersFromDom(e),
            kind: "press",
          },
          proto,
          track,
        );
        if (seq) {
          e.preventDefault();
          term.input(seq, true);
        }
        return;
      }

      // Normal buffer + no tracking → scroll the viewport.
      e.preventDefault();
      term.scrollLines(lines);
      renderer.markAllDirty();
      renderer.schedule();
    };

    const onContextMenu = (e: MouseEvent) => {
      // If the app captures right-clicks via mouse mode, suppress menu.
      if (mouseProto() !== "off" && mouseTrack() !== "none") {
        e.preventDefault();
      }
    };

    // ----- IME -----
    const onCompositionStart = () => {
      composing = true;
    };
    const onCompositionEnd = (e: CompositionEvent) => {
      composing = false;
      if (e.data) term.input(e.data, true);
      imeInput.value = "";
    };
    // IME: when the canvas gets focus we silently move focus to the hidden
    // textarea so OS composition events fire. We mark a re-entrancy guard
    // because `imeInput.focus()` blurs the canvas, which `canvas` listeners
    // would otherwise loop on.
    let imeForwarding = false;
    canvas.addEventListener("focusin", () => {
      if (imeForwarding) return;
      imeForwarding = true;
      try {
        imeInput.focus({ preventScroll: true });
      } finally {
        imeForwarding = false;
      }
    });

    // Keystrokes / paste / copy attach to the IME input (which is the actual
    // focused element after focusin forwarding), so OS composition events can
    // interleave with raw keydowns.
    imeInput.addEventListener("keydown", onKeyDown);
    imeInput.addEventListener("paste", onPaste);
    imeInput.addEventListener("copy", onCopy);
    canvas.addEventListener("mousedown", onMouseDown);
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("contextmenu", onContextMenu);
    imeInput.addEventListener("compositionstart", onCompositionStart);
    imeInput.addEventListener("compositionend", onCompositionEnd);
    // Initial focus → imeInput (not canvas) so keydowns flow correctly.
    imeInput.focus({ preventScroll: true });

    // ----- Settings hot-reload -----
    const unsubSettings = useSettingsStore.subscribe((s, prev) => {
      if (s.terminalTheme !== prev.terminalTheme) {
        const next = findTerminalTheme(s.terminalTheme);
        renderer.setPalette(paletteFromXtermTheme(next.theme));
      }
      if (s.terminalFontSize !== prev.terminalFontSize) {
        renderer.setOptions({ fontSize: s.terminalFontSize });
        // Re-resize so col/row counts stay correct with new cell metrics.
        const { cellWidth: cw, cellHeight: ch } = renderer.cellMetrics();
        const cols = Math.max(2, Math.floor(canvas.clientWidth / cw));
        const rows = Math.max(2, Math.floor(canvas.clientHeight / ch));
        term.resize(cols, rows);
        ws.resize(cols, rows);
      }
    });

    return () => {
      unsubSettings();
      cancelAnimationFrame(rafResize);
      ro.disconnect();
      imeInput.removeEventListener("keydown", onKeyDown);
      imeInput.removeEventListener("paste", onPaste);
      imeInput.removeEventListener("copy", onCopy);
      canvas.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("contextmenu", onContextMenu);
      imeInput.removeEventListener("compositionstart", onCompositionStart);
      imeInput.removeEventListener("compositionend", onCompositionEnd);
      writeParsedDispose.dispose();
      cursorDispose.dispose();
      scrollDispose.dispose();
      lineFeedDispose.dispose();
      dataDisposable.dispose();
      blockOverlay.dispose();
      ws.disconnect();
      renderer.dispose();
      try { term.dispose(); } catch { /* noop */ }
      // Guard against the parent already detaching the container (StrictMode
      // double-mount or fast HMR can reorder DOM teardown).
      if (canvas.parentNode === container) container.removeChild(canvas);
      if (imeInput.parentNode === container) container.removeChild(imeInput);
      termRef.current = null;
      rendererRef.current = null;
      wsRef.current = null;
      blockOverlayRef.current = null;
      searchRef.current = null;
      useUIStore.getState().setSendToTerminal(null);
      setDetectedDistro(null);
    };
  }, [conversationId]);

  return { attach, terminalRef: termRef, wsRef, detectedDistro, searchRef };
}
