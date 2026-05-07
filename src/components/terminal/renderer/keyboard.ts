// ---------------------------------------------------------------------------
// Keyboard event → terminal escape sequence.
//
// Translates browser KeyboardEvents to the byte sequences vim/htop/lazygit/
// fzf/tmux expect. Honors:
//   - DECCKM (application cursor keys mode) — vim sets this to ESC O A/B/C/D
//   - F-keys F1..F12
//   - Modifier params on arrows and F-keys (Shift, Alt, Ctrl)
//   - Bracketed paste — caller passes paste text separately, we wrap it
//
// Returns null when the event should be ignored (pure modifier press, etc.)
// ---------------------------------------------------------------------------

export interface KeyContext {
  /** Whether the terminal is in DECCKM (application cursor keys) mode. */
  applicationCursorKeys: boolean;
}

const MOD_SHIFT = 1;
const MOD_ALT = 2;
const MOD_CTRL = 4;

function modifierParam(e: KeyboardEvent): number {
  // Per xterm modifyOtherKeys: 1 + sum(modifier bits)
  let m = 0;
  if (e.shiftKey) m |= MOD_SHIFT;
  if (e.altKey) m |= MOD_ALT;
  if (e.ctrlKey) m |= MOD_CTRL;
  return m === 0 ? 0 : m + 1;
}

/** Build CSI sequence with optional modifier suffix. */
function csi(letter: string, mod: number, prefix = "1"): string {
  if (mod === 0) return `\x1b[${letter}`;
  return `\x1b[${prefix};${mod}${letter}`;
}

export function encodeKey(e: KeyboardEvent, ctx: KeyContext): string | null {
  // Pure modifier press — emit nothing.
  if (e.key === "Shift" || e.key === "Control" || e.key === "Alt" || e.key === "Meta") {
    return null;
  }

  // Cmd/Win shortcuts — let the browser handle them (so Cmd+C, Cmd+R, etc.
  // pass through). Selection's onCopy hook will catch Cmd+C separately.
  if (e.metaKey) return null;

  const mod = modifierParam(e);

  // Arrow keys — DECCKM-aware.
  switch (e.key) {
    case "ArrowUp":
      return ctx.applicationCursorKeys && mod === 0 ? "\x1bOA" : csi("A", mod);
    case "ArrowDown":
      return ctx.applicationCursorKeys && mod === 0 ? "\x1bOB" : csi("B", mod);
    case "ArrowRight":
      return ctx.applicationCursorKeys && mod === 0 ? "\x1bOC" : csi("C", mod);
    case "ArrowLeft":
      return ctx.applicationCursorKeys && mod === 0 ? "\x1bOD" : csi("D", mod);
    case "Home":
      return ctx.applicationCursorKeys && mod === 0 ? "\x1bOH" : csi("H", mod);
    case "End":
      return ctx.applicationCursorKeys && mod === 0 ? "\x1bOF" : csi("F", mod);
  }

  // Editing keys
  switch (e.key) {
    case "Insert":
      return mod === 0 ? "\x1b[2~" : `\x1b[2;${mod}~`;
    case "Delete":
      return mod === 0 ? "\x1b[3~" : `\x1b[3;${mod}~`;
    case "PageUp":
      return mod === 0 ? "\x1b[5~" : `\x1b[5;${mod}~`;
    case "PageDown":
      return mod === 0 ? "\x1b[6~" : `\x1b[6;${mod}~`;
  }

  // Function keys
  if (e.key.length > 1 && /^F([1-9]|1[0-2])$/.test(e.key)) {
    const n = Number(e.key.slice(1));
    return encodeFKey(n, mod);
  }

  // Tab + Backtab
  if (e.key === "Tab") {
    return e.shiftKey ? "\x1b[Z" : "\t";
  }

  // Enter / Return
  if (e.key === "Enter") {
    return e.altKey ? "\x1b\r" : "\r";
  }
  // Backspace — most shells expect DEL (0x7f); Ctrl+Backspace → BS (0x08)
  if (e.key === "Backspace") {
    if (e.ctrlKey) return "\x08";
    if (e.altKey) return "\x1b\x7f";
    return "\x7f";
  }
  // Escape
  if (e.key === "Escape") {
    return "\x1b";
  }

  // Single-character keys
  if (e.key.length === 1) {
    // Ctrl + letter → C0 (Ctrl+A = 0x01, Ctrl+Z = 0x1A)
    if (e.ctrlKey && !e.altKey) {
      const code = e.key.toLowerCase().charCodeAt(0);
      if (code >= 97 && code <= 122) {
        return String.fromCharCode(code - 96);
      }
      // Ctrl+@/space/[/\/]/^/_/?
      switch (e.key) {
        case "@": case " ": return "\x00";
        case "[": return "\x1b";
        case "\\": return "\x1c";
        case "]": return "\x1d";
        case "^": return "\x1e";
        case "_": return "\x1f";
        case "?": return "\x7f";
      }
    }
    // Alt + letter → ESC + letter (Meta encoding)
    if (e.altKey && !e.ctrlKey) {
      return "\x1b" + e.key;
    }
    return e.key;
  }

  return null;
}

function encodeFKey(n: number, mod: number): string {
  // F1-F4 use the SS3 (ESC O) form; F5-F12 use CSI.
  const ss3 = ["P", "Q", "R", "S"];
  if (n >= 1 && n <= 4) {
    return mod === 0 ? `\x1bO${ss3[n - 1]}` : `\x1b[1;${mod}${ss3[n - 1]}`;
  }
  const tildeNumbers = [15, 17, 18, 19, 20, 21, 23, 24]; // F5..F12
  const num = tildeNumbers[n - 5]!;
  return mod === 0 ? `\x1b[${num}~` : `\x1b[${num};${mod}~`;
}

/** Wrap pasted text with bracketed-paste markers when the mode is active. */
export function encodePaste(text: string, bracketedPaste: boolean): string {
  if (!bracketedPaste) return text;
  return "\x1b[200~" + text + "\x1b[201~";
}
