/**
 * Shared CodeMirror configuration used by every read-only viewer and the
 * project script editor. Centralizes:
 *   - Thin scrollbar style (installed once as a head <style>; matches the
 *     @bonobo/ui scrollbar-thin variant 1:1 because @uiw/react-codemirror
 *     drops className/component injection on .cm-scroller)
 *   - Theme extension: 100% height, mono font, subtle gutter wash, dimmed
 *     line numbers, lightly highlighted active-line + active-line gutter
 *   - Minimap factory: VS Code-style overview ruler on the right edge
 *     (powered by @replit/codemirror-minimap)
 *   - Async language loader + `useLanguageExtension` React hook covering
 *     26 languages via dynamic import (kept out of the initial bundle)
 */

import { useEffect, useState } from "react";
import { EditorView } from "@codemirror/view";
import type { Extension } from "@codemirror/state";
import { oneDark } from "@codemirror/theme-one-dark";
import { showMinimap } from "@replit/codemirror-minimap";

// ─── Global stylesheet ──────────────────────────────────────────────────
// Installed as a module-load side-effect so every CodeMirror surface picks
// it up regardless of which one mounts first. Idempotent via id guard.
//
// We deliberately install these as a head <style> rather than via
// `EditorView.theme()` because:
//   1. The CM6 baseTheme sets `.cm-content { flex-shrink: 0 }`, meaning
//      `.cm-content` always claims its full intrinsic width. With the
//      minimap also being `flex-shrink: 0; position: sticky; right: 0`,
//      the sticky minimap visually overlaps long lines unless we force
//      a right margin on each `.cm-line`. Theme-based overrides racing
//      against CM6 internals were unreliable.
//   2. `light-dark()` requires a `color-scheme` cascade that CodeMirror's
//      generated style classes don't always preserve. Direct dark-mode
//      values are simpler and the app is dark-only today.
//
// The selectors are NOT scoped to a theme class, so they apply to every
// CodeMirror instance on the page (which is what we want).
const STYLE_ID = "cm-shared-style";
const sharedCss = `
/* Thin scrollbar to match @bonobo/ui scrollbar-thin variant */
.cm-scroller {
  overflow: auto !important;
}
.cm-scroller::-webkit-scrollbar { width: 8px; height: 8px; }
.cm-scroller::-webkit-scrollbar-track { background: transparent; }
.cm-scroller::-webkit-scrollbar-thumb {
  background: rgba(255, 255, 255, 0.14);
  border-radius: 0;
  transition: background 150ms ease;
}
.cm-scroller::-webkit-scrollbar-thumb:hover { background: rgba(255, 255, 255, 0.32); }
.cm-scroller::-webkit-scrollbar-corner { background: transparent; }

/* Line-number gutter: solid background distinct from the code area,
   line numbers at ~78% opacity so they're readable but dimmer than
   body code. */
.cm-editor .cm-gutters:not(.cm-minimap-gutter) {
  background-color: #21252b !important;
  color: rgba(255, 255, 255, 0.78) !important;
  border-right: 1px solid var(--bonobo-color-border, #2c313a) !important;
  border-radius: 0 !important;
}
.cm-editor .cm-lineNumbers .cm-gutterElement {
  padding: 0 8px 0 6px;
  min-width: 32px;
  font-variant-numeric: tabular-nums;
}
.cm-editor .cm-activeLineGutter {
  background-color: rgba(255, 255, 255, 0.09) !important;
  color: rgba(255, 255, 255, 0.98) !important;
  font-weight: 600;
}
.cm-editor .cm-activeLine {
  background-color: rgba(255, 255, 255, 0.025) !important;
}

/* Modest right padding on content so the trailing chars of any line
   have breathing room before scrolling under the minimap. CM6 base
   sets cm-content flex-shrink to 0 so content always claims its
   intrinsic width; the minimap's sticky positioning DOES overlay
   content rather than reserving space. */
.cm-editor .cm-content {
  padding-right: 16px !important;
}

/* Minimap: solid opaque backdrop so any text scrolling underneath is
   visually HIDDEN, not blended. Plus z-index lift so we win stacking
   order against cm-line siblings if a future CM update changes paint order. */
.cm-editor .cm-minimap-gutter {
  background-color: #1a1d23 !important;
  border-left: 1px solid var(--bonobo-color-border, #2c313a) !important;
  z-index: 1;
}
`;

// HMR-safe injection: every module evaluation replaces the stylesheet
// content. Using `getElementById` + "skip if exists" caches the FIRST
// load's CSS forever across HMR cycles, which made the user stare at
// stale rules through iteration. Also clean up the orphan id from
// the previous shorter-named export (`cm-scrollbar-style`).
if (typeof document !== "undefined") {
  // Drop the legacy id from earlier iterations of this file.
  document.getElementById("cm-scrollbar-style")?.remove();

  let el = document.getElementById(STYLE_ID) as HTMLStyleElement | null;
  if (!el) {
    el = document.createElement("style");
    el.id = STYLE_ID;
    document.head.appendChild(el);
  }
  el.textContent = sharedCss;
}

// ─── Shared theme (font + sizing only) ──────────────────────────────────
// All visual styling for gutters / minimap / content padding lives in the
// global stylesheet above so we don't fight the CM6 theme cascade.
// This extension just sets editor-root font + height, which CM6 themes
// expect via the `&` selector.
const cmSharedTheme: Extension = EditorView.theme({
  "&": {
    fontSize: "12px",
    fontFamily: "var(--font-mono)",
    height: "100%",
  },
  "&.cm-focused": { outline: "none" },
});

// ─── Minimap ────────────────────────────────────────────────────────────
// @replit/codemirror-minimap renders a tiny overview of the doc on the
// right edge with a draggable viewport indicator (VS Code style). The
// `create` callback owns the container element; the library populates it
// each frame. Stable identity matters — building `create` inside `cmMinimap`
// keeps it tied to the call site without leaking module-level state.
export function cmMinimap(): Extension {
  return showMinimap.compute([], () => ({
    create: () => {
      const dom = document.createElement("div");
      dom.classList.add("bonobo-cm-minimap");
      return { dom };
    },
    // `blocks` paints abstract colored rectangles per syntax-token group
    // (matches VS Code's minimap aesthetic). `characters` paints actual
    // tiny glyphs in the foreground color, which on plain text or files
    // without a loaded language extension reads as a wall of monochrome
    // pixels — hence the "white minimap" effect.
    displayText: "blocks",
    showOverlay: "always",
  }));
}

// ─── Language loader ────────────────────────────────────────────────────
// All grammars are dynamically imported so the initial bundle stays small.
// Accepts either a language name (`"javascript"`, returned by the server's
// extToLanguage map) or a bare file extension (`"js"`, derived from a
// filename). Normalization handles both forms transparently.

/** Lazy singleton for `StreamLanguage`. Loaded on first legacy-mode use
 *  (bash/go/clike/etc.); first-class `@codemirror/lang-*` cases never hit
 *  this path. Hoisting keeps per-language branches to two lines and avoids
 *  re-resolving `@codemirror/language` on every language switch. */
let _streamLanguagePromise: Promise<typeof import("@codemirror/language")["StreamLanguage"]> | null = null;
function streamLanguage() {
  return (_streamLanguagePromise ??= import("@codemirror/language").then((m) => m.StreamLanguage));
}

export async function loadLanguageExtension(langOrExt: string | null): Promise<Extension | null> {
  // Normalize: lowercase, strip leading dot. Accepts "JavaScript", ".ts", "py", etc.
  const key = (langOrExt ?? "").toLowerCase().replace(/^\./, "");
  if (!key) return null;

  switch (key) {
    // First-class @codemirror/lang-* packages — preferred when available.
    case "javascript":
    case "js":
    case "jsx":
    case "mjs":
    case "cjs":
      return (await import("@codemirror/lang-javascript")).javascript({ jsx: true });
    case "typescript":
    case "ts":
    case "tsx":
      return (await import("@codemirror/lang-javascript")).javascript({ jsx: true, typescript: true });
    case "python":
    case "py":
      return (await import("@codemirror/lang-python")).python();
    case "json":
    case "jsonl":
      return (await import("@codemirror/lang-json")).json();
    case "yaml":
    case "yml":
      return (await import("@codemirror/lang-yaml")).yaml();
    case "markdown":
    case "md":
    case "mdown":
      return (await import("@codemirror/lang-markdown")).markdown();
    case "html":
    case "htm":
    case "xhtml":
    case "svg":
      return (await import("@codemirror/lang-html")).html();
    case "css":
    case "scss":
    case "less":
      return (await import("@codemirror/lang-css")).css();
    case "sql":
      return (await import("@codemirror/lang-sql")).sql();
    case "rust":
    case "rs":
      return (await import("@codemirror/lang-rust")).rust();
    case "cpp":
    case "cc":
    case "hpp":
    case "c":
    case "h":
      return (await import("@codemirror/lang-cpp")).cpp();
    case "php":
      return (await import("@codemirror/lang-php")).php();

    // Stream-parser modes from @codemirror/legacy-modes. Static import
    // paths keep Vite's dep-scan happy; `streamLanguage()` is a lazy
    // singleton so `@codemirror/language` resolves once across all modes.
    case "bash":
    case "sh":
    case "shell":
    case "zsh": {
      const [SL, { shell }] = await Promise.all([streamLanguage(), import("@codemirror/legacy-modes/mode/shell")]);
      return SL.define(shell);
    }
    case "go": {
      const [SL, { go }] = await Promise.all([streamLanguage(), import("@codemirror/legacy-modes/mode/go")]);
      return SL.define(go);
    }
    case "java":
    case "kotlin":
    case "kt":
    case "scala":
    case "csharp":
    case "cs": {
      const [SL, clike] = await Promise.all([streamLanguage(), import("@codemirror/legacy-modes/mode/clike")]);
      const parser =
        key === "kotlin" || key === "kt" ? clike.kotlin :
        key === "scala" ? clike.scala :
        key === "csharp" || key === "cs" ? clike.csharp :
        clike.java;
      return SL.define(parser);
    }
    case "ruby":
    case "rb": {
      const [SL, { ruby }] = await Promise.all([streamLanguage(), import("@codemirror/legacy-modes/mode/ruby")]);
      return SL.define(ruby);
    }
    case "lua": {
      const [SL, { lua }] = await Promise.all([streamLanguage(), import("@codemirror/legacy-modes/mode/lua")]);
      return SL.define(lua);
    }
    case "swift": {
      const [SL, { swift }] = await Promise.all([streamLanguage(), import("@codemirror/legacy-modes/mode/swift")]);
      return SL.define(swift);
    }
    case "r": {
      const [SL, { r }] = await Promise.all([streamLanguage(), import("@codemirror/legacy-modes/mode/r")]);
      return SL.define(r);
    }
    case "toml": {
      const [SL, { toml }] = await Promise.all([streamLanguage(), import("@codemirror/legacy-modes/mode/toml")]);
      return SL.define(toml);
    }
    case "xml": {
      const [SL, { xml }] = await Promise.all([streamLanguage(), import("@codemirror/legacy-modes/mode/xml")]);
      return SL.define(xml);
    }
    case "haskell":
    case "hs": {
      const [SL, { haskell }] = await Promise.all([streamLanguage(), import("@codemirror/legacy-modes/mode/haskell")]);
      return SL.define(haskell);
    }
    case "erlang":
    case "erl": {
      const [SL, { erlang }] = await Promise.all([streamLanguage(), import("@codemirror/legacy-modes/mode/erlang")]);
      return SL.define(erlang);
    }
    case "protobuf":
    case "proto": {
      const [SL, { protobuf }] = await Promise.all([streamLanguage(), import("@codemirror/legacy-modes/mode/protobuf")]);
      return SL.define(protobuf);
    }
    case "docker":
    case "dockerfile": {
      const [SL, { dockerFile }] = await Promise.all([streamLanguage(), import("@codemirror/legacy-modes/mode/dockerfile")]);
      return SL.define(dockerFile);
    }
    default:
      return null;
  }
}

/**
 * Hook variant of `loadLanguageExtension`. Returns `null` while the
 * grammar is loading (or if the language isn't recognized) — consumers
 * just append the result to their `extensions` array when present.
 * Re-runs when `langOrExt` changes; the in-flight promise is debounced
 * via a `cancelled` flag so racey switches resolve to the latest value.
 */
export function useLanguageExtension(langOrExt: string | null): Extension | null {
  const [ext, setExt] = useState<Extension | null>(null);
  useEffect(() => {
    let cancelled = false;
    loadLanguageExtension(langOrExt).then((e) => {
      if (!cancelled) setExt(e);
    });
    return () => {
      cancelled = true;
    };
  }, [langOrExt]);
  return ext;
}

// ─── Combined theme ─────────────────────────────────────────────────────
// @uiw/react-codemirror appends its `theme` prop LAST in the extension
// list, so themes passed there win over any extension-array entries for
// matching selectors. `oneDark` defines `.cm-gutters`, `.cm-content`,
// `.cm-activeLine`, etc. — so to override them we must wrap oneDark
// together with our shared overrides and pass the bundle via `theme`.
// Order matters: oneDark first, our overrides after.
export const cmCombinedTheme: Extension = [oneDark, cmSharedTheme];
