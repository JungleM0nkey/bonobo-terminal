/**
 * Shared CodeMirror configuration for read-only file/content viewers.
 * Used by HtmlPreviewWindow and DocumentViewerWindow.
 */

import { html as langHtml } from "@codemirror/lang-html";
import { json as langJson } from "@codemirror/lang-json";
import { EditorView } from "@codemirror/view";

export const codeViewerTheme = EditorView.theme({
  "&": {
    fontSize: "12px",
    fontFamily: "var(--font-mono)",
    height: "100%",
  },
  "&.cm-focused": { outline: "none" },
  ".cm-gutters": {
    borderRight: "1px solid var(--bonobo-color-border)",
    borderRadius: "0",
  },
});

export const HTML_EXT = new Set(["html", "htm", "xml", "svg", "xhtml"]);
export const JSON_EXT = new Set(["json"]);

export function langExtension(ext: string) {
  if (HTML_EXT.has(ext)) return langHtml();
  if (JSON_EXT.has(ext)) return langJson();
  return [];
}
