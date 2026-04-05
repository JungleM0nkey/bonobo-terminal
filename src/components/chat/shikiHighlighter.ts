/**
 * Shiki syntax highlighter plugin for Streamdown.
 *
 * Lazy-loads Shiki with a minimal set of languages to keep the bundle small.
 * Uses dual themes (dark + light) for Mantine theme support.
 */
import type { CodeHighlighterPlugin } from "streamdown";
import type { BundledLanguage } from "shiki";

// Languages we actually expect from LLM output — loaded on demand by Shiki
const SUPPORTED_LANGUAGES: BundledLanguage[] = [
  "python", "javascript", "typescript", "bash", "json", "html", "css",
  "yaml", "sql", "go", "rust", "ruby", "java", "cpp", "c", "xml",
  "markdown", "diff", "shell", "tsx", "jsx", "lua", "swift", "kotlin",
  "php", "dockerfile", "makefile", "toml", "graphql", "terraform",
];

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

// Kick off loading immediately on import
getHighlighter();

function doHighlight(hl: Highlighter, code: string, language: BundledLanguage) {
  // codeToTokens returns TokensResult: { tokens, fg, bg, ... }
  // which is structurally compatible with Streamdown's HighlightResult
  const result = hl.codeToTokens(code, {
    lang: language,
    themes: { dark: DARK_THEME, light: LIGHT_THEME },
  });
  // Cast — TokensResult has tokens/fg/bg which matches HighlightResult shape
  return result as unknown as ReturnType<CodeHighlighterPlugin["highlight"]>;
}

export const shikiPlugin: CodeHighlighterPlugin = {
  name: "shiki",
  type: "code-highlighter",

  getSupportedLanguages: () => SUPPORTED_LANGUAGES,
  getThemes: () => [DARK_THEME, LIGHT_THEME],
  supportsLanguage: (lang: BundledLanguage) => SUPPORTED_LANGUAGES.includes(lang),

  highlight(options, callback) {
    if (highlighter) {
      try {
        return doHighlight(highlighter, options.code, options.language);
      } catch {
        return null;
      }
    }

    // Async path — load highlighter then callback
    if (callback) {
      getHighlighter().then((hl) => {
        try {
          const result = doHighlight(hl, options.code, options.language);
          if (result) callback(result);
        } catch {
          // unsupported language — no callback
        }
      });
    }
    return null;
  },
};
