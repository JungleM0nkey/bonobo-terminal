// ---------------------------------------------------------------------------
// Markdown normalizer — fixes formatting issues from LLMs that emit broken
// markdown (missing blank lines, headers without spaces, fences without newlines).
// Runs on every render (including streaming) so must be fast.
// ---------------------------------------------------------------------------

/** Known code-fence languages — used to split "```mermaidcontent" → "```mermaid\ncontent" */
const FENCE_LANGS =
  "mermaid|javascript|typescript|python|bash|json|html|css|yaml|toml|sql|graphql|go|rust|ruby|java|cpp|c|xml|markdown|md|diff|sh|shell|text|plaintext|txt|tsx|jsx|rs|zig|lua|swift|kotlin|php|r|dockerfile|makefile|cmake|proto|terraform|hcl";

const FENCE_LANG_RE = new RegExp(
  `\`\`\`(${FENCE_LANGS})([^\\n\`])`,
  "gi",
);

const CODE_SPLIT_PATTERNS: Array<[RegExp, string]> = [
  [/([a-zA-Z0-9)}\]'"`])(import\s)/g, "$1\n$2"],
  [/([a-zA-Z0-9)}\]'"`])(from\s)/g, "$1\n$2"],
  [/([^\n\s{])(def\s+\w)/g, "$1\n$2"],
  [/([^\n\s{])(class\s+\w)/g, "$1\n$2"],
  [/(\))(print\s*\()/g, "$1\n$2"],
  [/(\))(return[\s(])/g, "$1\n$2"],
  [/(\))(raise[\s(])/g, "$1\n$2"],
  [/(\))(yield[\s(])/g, "$1\n$2"],
  [/(\))(if\s+\w)/g, "$1\n$2"],
  [/(\))(elif\s+\w)/g, "$1\n$2"],
  [/(\))(else\s*:)/g, "$1\n$2"],
  [/(\))(for\s+\w)/g, "$1\n$2"],
  [/(\))(while\s+\w)/g, "$1\n$2"],
  [/(\))(try\s*:)/g, "$1\n$2"],
  [/(\))(except[\s:(])/g, "$1\n$2"],
  [/(\))(finally\s*:)/g, "$1\n$2"],
  [/(\))(with\s+\w)/g, "$1\n$2"],
  [/(\))(assert\s+\w)/g, "$1\n$2"],
];

const REPAIR_LANGS = new Set(["python", "py"]);

function repairCodeNewlines(md: string): string {
  const lines = md.split("\n");
  let inCodeBlock = false;
  let currentLang = "";
  let changed = false;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trimStart();
    if (trimmed.startsWith("```")) {
      if (inCodeBlock) { inCodeBlock = false; currentLang = ""; }
      else { inCodeBlock = true; currentLang = trimmed.slice(3).trim().toLowerCase(); }
      continue;
    }
    if (!inCodeBlock || !REPAIR_LANGS.has(currentLang)) continue;
    if (lines[i].length < 8 || trimmed.startsWith("#")) continue;

    let line = lines[i];
    for (const [pattern, replacement] of CODE_SPLIT_PATTERNS) {
      line = line.replace(pattern, replacement);
    }
    if (line !== lines[i]) { lines[i] = line; changed = true; }
  }

  return changed ? lines.join("\n") : md;
}

export function normalizeMarkdown(md: string): string {
  if (!md) return md;
  let result = md;
  result = result.replace(/([^\n#])(#{2,6})(?=[^\n#])/g, "$1\n\n$2");
  result = result.replace(/([^\n])\n(#{1,6}\s)/g, "$1\n\n$2");
  result = result.replace(/^(#{1,6})([^\s#\n])/gm, "$1 $2");
  result = result.replace(/^(#{1,6}\s+.+?[a-z])([A-Z][a-z])/gm, "$1\n\n$2");
  result = result.replace(/([a-z0-9).\]"':])(\*\*[A-Za-z])/g, "$1\n\n$2");
  result = result.replace(/([a-zA-Z0-9).>\]"'`:])- (\*\*|[A-Z~`])/g, "$1\n- $2");
  result = result.replace(/([a-zA-Z0-9).\]"':])(\d+\.\s+[A-Z])/g, "$1\n$2");
  result = result.replace(/([a-zA-Z0-9).\]"'`:])(\|\s*\w+\s*\|)/g, "$1\n\n$2");
  result = result.replace(/\|\|(?=[-\s:|A-Za-z\d])/g, "|\n|");
  result = result.replace(/([^\n])\n(```\w)/g, "$1\n\n$2");
  result = result.replace(/([^\n`])(```\w)/g, "$1\n\n$2");
  result = result.replace(/(```)\n([#\-*>])/g, "$1\n\n$2");
  result = result.replace(FENCE_LANG_RE, "```$1\n$2");
  result = repairCodeNewlines(result);
  result = result.replace(/([a-z]{2})\.([A-Z])/g, "$1. $2");
  result = result.replace(/\n{4,}/g, "\n\n\n");
  return result;
}

const BARE_URL_RE = /https?:\/\/[^\s<>\[\]"`]+/g;

function trimUrl(url: string): string {
  let u = url.replace(/[.,;:!?'"\\]+$/, "");
  while (u.endsWith(")")) {
    const opens = (u.match(/\(/g) || []).length;
    const closes = (u.match(/\)/g) || []).length;
    if (closes > opens) u = u.slice(0, -1);
    else break;
  }
  return u;
}

function autolinkSegment(text: string): string {
  const stash: string[] = [];
  const safe = text.replace(/!?\[[^\]]*\]\([^)]*\)/g, (m) => {
    stash.push(m);
    return `\x00LINK${stash.length - 1}\x00`;
  });
  const linked = safe.replace(BARE_URL_RE, (raw) => {
    const url = trimUrl(raw);
    if (!url || url === "https://" || url === "http://") return raw;
    return `[${url}](${url})` + raw.slice(url.length);
  });
  return linked.replace(/\x00LINK(\d+)\x00/g, (_, i) => stash[Number(i)]);
}

export function autolinkUrls(md: string): string {
  if (!md) return md;
  let inCodeBlock = false;
  const lines = md.split("\n");

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trimStart();
    if (trimmed.startsWith("```")) { inCodeBlock = !inCodeBlock; continue; }
    if (inCodeBlock || !lines[i].includes("://")) continue;

    const parts = lines[i].split(/(`[^`]+`)/g);
    let changed = false;
    for (let j = 0; j < parts.length; j++) {
      if (j % 2 === 1) continue;
      const replaced = autolinkSegment(parts[j]);
      if (replaced !== parts[j]) { parts[j] = replaced; changed = true; }
    }
    if (changed) lines[i] = parts.join("");
  }

  return lines.join("\n");
}
