/**
 * Shiki syntax highlighter plugin for Streamdown.
 * Lazy-loads Shiki with a minimal set of languages.
 */
import type { CodeHighlighterPlugin } from "streamdown";
import type { BundledLanguage, SpecialLanguage } from "shiki";

type HighlightLanguage = BundledLanguage | SpecialLanguage;

const SUPPORTED_LANGUAGES: HighlightLanguage[] = [
  "plaintext",
  "python", "javascript", "typescript", "bash", "json", "html", "css",
  "yaml", "sql", "go", "rust", "ruby", "java", "cpp", "c", "xml",
  "markdown", "diff", "shell", "tsx", "jsx", "lua", "swift", "kotlin",
  "php", "dockerfile", "makefile", "toml", "graphql", "terraform",
];

const SUPPORTED_SET = new Set<string>(SUPPORTED_LANGUAGES);

function resolveLanguage(lang: unknown): HighlightLanguage {
  if (typeof lang !== "string" || !lang) return "plaintext";
  return SUPPORTED_SET.has(lang) ? (lang as HighlightLanguage) : "plaintext";
}

const DARK_THEME = "vitesse-dark" as const;
const LIGHT_THEME = "vitesse-light" as const;

type Highlighter = Awaited<ReturnType<typeof import("shiki").createHighlighter>>;

let highlighter: Highlighter | null = null;
let loading: Promise<Highlighter> | null = null;

async function getHighlighter(): Promise<Highlighter> {
  if (highlighter) return highlighter;
  if (!loading) {
    loading = import("shiki").then(async (shiki) => {
      highlighter = await shiki.createHighlighter({
        themes: [DARK_THEME, LIGHT_THEME],
        langs: SUPPORTED_LANGUAGES,
      });
      return highlighter;
    });
  }
  return loading;
}

getHighlighter();

function doHighlight(hl: Highlighter, code: string, language: HighlightLanguage) {
  const result = hl.codeToTokens(code, {
    lang: language,
    themes: { dark: DARK_THEME, light: LIGHT_THEME },
  });
  return result as unknown as ReturnType<CodeHighlighterPlugin["highlight"]>;
}

export const shikiPlugin: CodeHighlighterPlugin = {
  name: "shiki",
  type: "code-highlighter",
  getSupportedLanguages: () => SUPPORTED_LANGUAGES as BundledLanguage[],
  getThemes: () => [DARK_THEME, LIGHT_THEME],
  supportsLanguage: () => true,

  highlight(options, callback) {
    const lang = resolveLanguage(options.language);
    if (highlighter) {
      try { return doHighlight(highlighter, options.code, lang); }
      catch { return null; }
    }
    if (callback) {
      getHighlighter().then((hl) => {
        try {
          const result = doHighlight(hl, options.code, lang);
          if (result) callback(result);
        } catch { /* leave unstyled */ }
      });
    }
    return null;
  },
};
