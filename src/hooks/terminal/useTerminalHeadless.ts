import { useCallback, useEffect, useRef, useState } from "react";
import { Terminal as HeadlessTerminal } from "@xterm/headless";
import { TerminalWS, GLOBAL_SESSION_KEY } from "../../services/terminalService.js";
import { useUIStore } from "../../stores/uiStore.js";
import { useSettingsStore } from "../../stores/settingsStore.js";
import { useToolStore } from "../../stores/toolStore.js";
import { findTerminalTheme } from "../../components/terminal/terminalThemes.js";
import type { DistroId } from "../../components/terminal/distroIcons.js";
import {
  CanvasRenderer,
  BlockOverlay,
  TerminalSearch,
  ViewportYStore,
  paletteFromXtermTheme,
  encodeKey,
  encodePaste,
  encodeMouseEvent,
  buttonFromDom,
  buttonFromWheel,
  modifiersFromDom,
  pixelToCell,
  extractSelectionText,
  TEXT_LEFT_PAD_PX,
  type Selection,
} from "../../components/terminal/renderer/index.js";

interface UseTerminalHeadlessOptions {
  conversationId: string | null;
}

// Nerd-Font first: Canvas2D's per-glyph fallback through a CSS family list is
// unreliable for Private-Use-Area codepoints (Starship icons, devicon glyphs).
// If the first available font claims monospace coverage, the browser stops
// there and renders missing PUA glyphs as `.notdef` (tofu). Putting a font
// that has BOTH the standard glyphs AND the Nerd Font icons first means every
// codepoint resolves from a single coherent family.
const FONT_FAMILY =
  "'MesloLGM Nerd Font Mono', 'JetBrainsMono Nerd Font Mono', 'JetBrains Mono', 'Fira Code', 'Cascadia Code', monospace";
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
  /** ViewportY pub/sub. NOT React state — the BlockOverlayLayer subscribes
   *  imperatively and writes one DOM transform per change, so scroll events
   *  never trigger React reconciliation. Reused across the hook's lifetime. */
  const viewportYStoreRef = useRef<ViewportYStore | null>(null);
  if (!viewportYStoreRef.current) viewportYStoreRef.current = new ViewportYStore();
  const [cellMetrics, setCellMetrics] = useState({ cellWidth: 0, cellHeight: 0 });
  const [hostElement, setHostElement] = useState<HTMLElement | null>(null);

  const attach = useCallback((el: HTMLDivElement | null) => {
    containerRef.current = el;
    setHostElement(el);
  }, []);

  // When no conversation is active the panel still mounts a terminal — it
  // attaches to the reserved global PTY session so users can type commands
  // without first starting a chat. Tool mirroring (which is conv-scoped) is
  // unaffected; tools always target their conv's session, never global.
  const sessionKey = conversationId ?? GLOBAL_SESSION_KEY;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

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
    ws.connect(sessionKey);

    const dataDisposable = term.onData((d) => ws.send(d));
    /** Last cursor row we painted; used to clean the previous cursor on move. */
    let prevCursorY = term.buffer.active.cursorY;
    /** Push the current viewportY into the store. The store dedupes
     *  no-op writes, so heavy `cat`/htop output doesn't fan out per parsed
     *  chunk. Cheap (one method call + Set iteration) — no React render. */
    const viewportYStore = viewportYStoreRef.current!;
    viewportYStore.set(term.buffer.active.viewportY);
    const publishViewportYIfChanged = () => {
      viewportYStore.set(term.buffer.active.viewportY);
    };
    const writeParsedDispose = term.onWriteParsed(() => {
      const cy = term.buffer.active.cursorY;
      renderer.markRow(prevCursorY);
      renderer.markRow(cy);
      prevCursorY = cy;
      renderer.schedule();
      // Don't re-publish viewportY on every parsed chunk — onScroll /
      // onLineFeed are the only events where it actually changes.
    });
    const cursorDispose = term.onCursorMove(() => {
      const cy = term.buffer.active.cursorY;
      // Both the OLD and NEW rows must repaint so the cursor doesn't leave
      // an alpha-blended ghost behind on its previous position.
      renderer.markRow(prevCursorY);
      renderer.markRow(cy);
      prevCursorY = cy;
      renderer.schedule();
    });
    const scrollDispose = term.onScroll(() => {
      // No markAllDirty — paint() detects the viewportY shift and routes
      // through the scroll-and-blit fast path.
      renderer.schedule();
      publishViewportYIfChanged();
    });
    const lineFeedDispose = term.onLineFeed(() => {
      // markAllDirty is required here, NOT redundant with onWriteParsed.
      // onWriteParsed is frame-throttled ("fires at most once per frame") and
      // only marks prev + current cursor row, so a multi-LF chunk leaves
      // intermediate rows un-marked. The scroll-and-blit fast path in paint()
      // can't recover them: blit assumes content unchanged + viewport shifted,
      // which is false when LFs both write content AND scroll. Without this,
      // streaming output / TUI redraws / tab-switch-back stay stale until a
      // canvas click forces markAllDirty via the selection-begin path.
      renderer.markAllDirty();
      renderer.schedule();
      publishViewportYIfChanged();
    });

    // Send-to-terminal API for chat code blocks.
    useUIStore.getState().setSendToTerminal((data: string) => ws.send(data));
    // Typed run-in-terminal — emits OSC 633 toolStart server-side so the chat
    // command appears as a tracked tool block.
    useUIStore.getState().setRunInTerminal((cmd: string) => {
      const blockId = `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      ws.runBlock(cmd, blockId);
    });

    // ----- Initial size & ResizeObserver -----
    // Read sizes from `container` (CSS 100%/100%, observed by RO), never from
    // `canvas` — `resizeCanvas()` overwrites canvas inline width/height with
    // fixed pixel values, so canvas.clientWidth stops tracking the parent.
    const dpr0 = window.devicePixelRatio || 1;
    const initialW = container.clientWidth;
    const initialH = container.clientHeight;
    if (initialW > 0 && initialH > 0) {
      renderer.resizeCanvas(initialW, initialH, dpr0);
      const { cellWidth, cellHeight } = renderer.cellMetrics();
      setCellMetrics({ cellWidth, cellHeight });
      const initialCols = Math.max(2, Math.floor((initialW - TEXT_LEFT_PAD_PX) / cellWidth));
      const initialRows = Math.max(2, Math.floor(initialH / cellHeight));
      term.resize(initialCols, initialRows);
      ws.resize(initialCols, initialRows);
      renderer.schedule();
    }

    let rafResize = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(rafResize);
      rafResize = requestAnimationFrame(() => {
        const cssW = container.clientWidth;
        const cssH = container.clientHeight;
        if (cssW === 0 || cssH === 0) return;
        const dpr = window.devicePixelRatio || 1;
        renderer.resizeCanvas(cssW, cssH, dpr);
        const { cellWidth: cw, cellHeight: ch } = renderer.cellMetrics();
        setCellMetrics({ cellWidth: cw, cellHeight: ch });
        const cols = Math.max(2, Math.floor((cssW - TEXT_LEFT_PAD_PX) / cw));
        const rows = Math.max(2, Math.floor(cssH / ch));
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

      // Block jump-nav (Ctrl+↑ / Ctrl+↓) — scroll viewport to the previous /
      // next OSC 633 block boundary. Only when no text mode is consuming
      // arrows (e.g. an alt-screen TUI like vim/htop).
      if (e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey && term.buffer.active.type === "normal") {
        if (e.key === "ArrowUp" || e.key === "ArrowDown") {
          const cur = term.buffer.active.viewportY;
          const target = e.key === "ArrowUp"
            ? blockOverlay.prevBefore(cur)
            : blockOverlay.nextAfter(cur);
          if (target) {
            e.preventDefault();
            term.scrollLines(target.start.line - cur);
            return;
          }
        }
      }

      // Inline approval keyboard shortcuts: `a` approve / `d` deny while a
      // pending approval is visible in the viewport.
      if (!e.ctrlKey && !e.altKey && !e.metaKey && (e.key === "a" || e.key === "d")) {
        const pendingId = pendingApprovalInViewport(term, blockOverlay);
        if (pendingId) {
          const pa = useToolStore.getState().pendingApprovals.get(pendingId);
          if (pa) {
            e.preventDefault();
            pa.resolve(e.key === "a" ? "tool:approve" : "tool:deny");
            return;
          }
        }
      }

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
      const { col, row } = pixelToCell(e, rect, cw, ch, term.cols, term.rows, TEXT_LEFT_PAD_PX);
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
      const { col, row } = pixelToCell(e, rect, cw, ch, term.cols, term.rows, TEXT_LEFT_PAD_PX);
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
        const viewportY = term.buffer.active.viewportY;
        const oldHead = renderer.selection.head;
        const anchor = renderer.selection.anchor;
        const newBufferY = viewportY + row;
        renderer.selection = {
          ...renderer.selection,
          head: { col, bufferY: newBufferY },
        };
        // Mark only the rows whose selection coverage could have changed: the
        // range spanning oldHead, newHead, and anchor. Avoids the full-grid
        // repaint that fired on every mousemove during drag-select.
        const minBy = Math.min(oldHead.bufferY, newBufferY, anchor.bufferY);
        const maxBy = Math.max(oldHead.bufferY, newBufferY, anchor.bufferY);
        for (let by = minBy; by <= maxBy; by++) {
          const r = by - viewportY;
          if (r >= 0 && r < term.rows) renderer.markRow(r);
        }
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
          const { col, row } = pixelToCell(e, rect, cw, ch, term.cols, term.rows, TEXT_LEFT_PAD_PX);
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
        const { col, row } = pixelToCell(e, rect, cw, ch, term.cols, term.rows, TEXT_LEFT_PAD_PX);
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

      // Normal buffer + no tracking → scroll the viewport. term.scrollLines
      // synchronously fires onScroll, which schedules the paint via the
      // blit path — no need to mark dirty here.
      e.preventDefault();
      term.scrollLines(lines);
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
    const onFocusIn = () => {
      if (imeForwarding) return;
      imeForwarding = true;
      try {
        imeInput.focus({ preventScroll: true });
      } finally {
        imeForwarding = false;
      }
    };
    canvas.addEventListener("focusin", onFocusIn);

    // Keystrokes / paste / copy attach to the IME input (which is the actual
    // focused element after focusin forwarding), so OS composition events can
    // interleave with raw keydowns.
    imeInput.addEventListener("keydown", onKeyDown);
    imeInput.addEventListener("paste", onPaste);
    imeInput.addEventListener("copy", onCopy);
    // Mousedown is always listening; move/up only attach during an active
    // press (selection drag OR mouse-mode tracking). This avoids a global
    // mousemove listener firing at 60+ Hz when the user isn't interacting,
    // and confines the lifetime of those listeners to a single press cycle.
    let windowDragActive = false;
    const wrappedOnMouseDown = (e: MouseEvent) => {
      onMouseDown(e);
      if (!windowDragActive) {
        windowDragActive = true;
        window.addEventListener("mousemove", onMouseMove);
        window.addEventListener("mouseup", wrappedOnMouseUp);
      }
    };
    const wrappedOnMouseUp = (e: MouseEvent) => {
      onMouseUp(e);
      if (windowDragActive) {
        windowDragActive = false;
        window.removeEventListener("mousemove", onMouseMove);
        window.removeEventListener("mouseup", wrappedOnMouseUp);
      }
    };
    canvas.addEventListener("mousedown", wrappedOnMouseDown);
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
        const cols = Math.max(2, Math.floor((container.clientWidth - TEXT_LEFT_PAD_PX) / cw));
        const rows = Math.max(2, Math.floor(container.clientHeight / ch));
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
      canvas.removeEventListener("mousedown", wrappedOnMouseDown);
      // Defensive: also clean up window listeners if a press was in flight.
      if (windowDragActive) {
        window.removeEventListener("mousemove", onMouseMove);
        window.removeEventListener("mouseup", wrappedOnMouseUp);
      }
      canvas.removeEventListener("focusin", onFocusIn);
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
      useUIStore.getState().setRunInTerminal(null);
      setDetectedDistro(null);
    };
  }, [sessionKey]);

  return {
    attach,
    terminalRef: termRef,
    wsRef,
    detectedDistro,
    searchRef,
    blockOverlayRef,
    viewportYStore: viewportYStoreRef.current,
    cellMetrics,
    hostElement,
  };
}

/**
 * Find the id of the topmost approval block whose row is currently visible.
 * Used by the `a`/`d` keyboard shortcut to know which approval to resolve.
 */
function pendingApprovalInViewport(
  term: HeadlessTerminal,
  overlay: BlockOverlay,
): string | null {
  const viewportY = term.buffer.active.viewportY;
  const bottom = viewportY + term.rows;
  for (const b of overlay.list()) {
    if (b.kind !== "approval" || b.approvalState !== "pending") continue;
    const y = b.start.line;
    if (y >= viewportY && y < bottom) return b.id;
  }
  return null;
}
