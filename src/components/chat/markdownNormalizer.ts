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

// ---------------------------------------------------------------------------
// Code newline repair — fixes concatenated statements inside code blocks.
// Weak LLMs sometimes emit "import osimport sys" or "def foo():def bar():".
// Uses line-by-line fence tracking so it works during streaming when blocks
// are not yet closed.
// ---------------------------------------------------------------------------

/**
 * Statement-start keywords that should always begin on their own line.
 * Matches when the keyword is directly preceded by a non-whitespace char
 * (indicating missing newline). Each entry: [regex, replacement template].
 *
 * Order matters — more specific patterns first to avoid partial matches.
 */
const CODE_SPLIT_PATTERNS: Array<[RegExp, string]> = [
  // "from X import Yimport Z" → split before standalone "import" that follows
  // end of an import value (word char or closing paren).  The "from" keyword
  // is NOT preceded by a non-whitespace char here — so the generic import
  // rule below covers "import Ximport Y" while this covers the from→import seam.

  // import / from — only split when preceded by an alphanumeric char (end of
  // identifier), closing paren/bracket, or closing quote.  Uses [a-zA-Z0-9]
  // instead of \w to exclude underscore — "re_import" is a valid identifier,
  // not two concatenated statements.
  [/([a-zA-Z0-9)}\]'"`])(import\s)/g, "$1\n$2"],
  [/([a-zA-Z0-9)}\]'"`])(from\s)/g, "$1\n$2"],

  // def / class — preceded by any non-whitespace, non-open-brace char.
  // The { exclusion prevents splitting JS/TS "export { default } class X".
  [/([^\n\s{])(def\s+\w)/g, "$1\n$2"],
  [/([^\n\s{])(class\s+\w)/g, "$1\n$2"],

  // Statements that typically follow a closing paren: print(...) print(...)
  [/(\))(print\s*\()/g, "$1\n$2"],
  [/(\))(return[\s(])/g, "$1\n$2"],
  [/(\))(raise[\s(])/g, "$1\n$2"],
  [/(\))(yield[\s(])/g, "$1\n$2"],

  // Control flow glued after a closing paren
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

/**
 * Repair missing newlines in code blocks — weak models sometimes concatenate
 * statements without line breaks (e.g., "import osimport sys").
 *
 * Uses line-by-line fence tracking (not regex-based code block splitting) so
 * it works correctly during streaming when code blocks are not yet closed.
 *
 * Only operates inside fenced code blocks to avoid prose interference.
 */
function repairCodeNewlines(md: string): string {
  const lines = md.split("\n");
  let inCodeBlock = false;
  let changed = false;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trimStart();

    // Toggle code fence state
    if (trimmed.startsWith("```")) {
      inCodeBlock = !inCodeBlock;
      continue;
    }

    // Only transform lines inside code blocks
    if (!inCodeBlock) continue;

    // Fast path — skip short lines (can't contain two concatenated statements)
    if (lines[i].length < 8) continue;

    // Skip comment lines (Python #, JS //, shell #) — keywords in comments
    // are not concatenated statements.
    const stripped = trimmed;
    if (stripped.startsWith("#") || stripped.startsWith("//")) continue;

    let line = lines[i];
    for (const [pattern, replacement] of CODE_SPLIT_PATTERNS) {
      // Reset lastIndex for global regexes
      pattern.lastIndex = 0;
      line = line.replace(pattern, replacement);
    }

    if (line !== lines[i]) {
      lines[i] = line;
      changed = true;
    }
  }

  return changed ? lines.join("\n") : md;
}

/**
 * Normalize common markdown formatting issues from LLM output.
 *
 * Fixes:
 * 0. Strip residual XML tool-call markup that leaked through stream interceptor
 * 1. Missing blank line before headers (## Title with no preceding blank line)
 * 2. Headers without space after # (###Title → ### Title)
 * 3. Bold text acting as section headers glued to preceding text
 * 4. Inline list items glued to preceding text (text- Item)
 * 5. Missing newline before/after code fences
 * 6. Code fence language running into content (```mermaidcontent → ```mermaid\ncontent)
 * 7. Excessive blank lines (>2 consecutive → 2)
 */
export function normalizeMarkdown(md: string): string {
  if (!md) return md;

  let result = md;

  // 0. Strip residual XML tool-call markup that leaked through the stream interceptor.
  //    The interceptor buffers <tool_call>...</tool_call> blocks, but partial XML can
  //    leak into content when the model emits <function=...> without a <tool_call> wrapper,
  //    or when tag boundaries split across SSE chunks.
  //    This catches: <function=name>, </function>, <parameter=key>, </parameter>,
  //    <tool_call>, </tool_call>, and any content inside them.
  result = result.replace(/<tool_call>[\s\S]*?<\/tool_call>/g, "");
  result = result.replace(/<function=[^>]*>[\s\S]*?<\/function>/g, "");
  result = result.replace(/<\/?(tool_call|function(?:=[^>]*)?|parameter(?:=[^>]*)?)>/g, "");

  // 1. Insert newline before mid-line headers (##+ not at start of line).
  //    "text###Title" → "text\n\n###Title" AND "text### Title" → "text\n\n### Title"
  //    Uses #{2,6} (not #{1,6}) to avoid matching # in URLs or other contexts.
  //    Lookahead excludes \n and # to avoid breaking #### (larger header) sequences.
  result = result.replace(/([^\n#])(#{2,6})(?=[^\n#])/g, "$1\n\n$2");

  // 2. Ensure blank line before headers that already start a line but lack a blank line above.
  //    "text\n## Title" → "text\n\n## Title"
  result = result.replace(/([^\n])\n(#{1,6}\s)/g, "$1\n\n$2");

  // 3. Fix headers missing space after #.
  //    "###1. Title" → "### 1. Title"
  //    "###Title" → "### Title"
  //    Only at start of line to avoid breaking anchor links like [](#foo).
  result = result.replace(/^(#{1,6})([^\s#\n])/gm, "$1 $2");

  // 3.5. Ensure blank line AFTER headings when body text follows on the same line.
  //      "## Access StatusPrevious SSH" → "## Access Status\n\nPrevious SSH"
  //      "## Services Running on melmboxThe server" → "...melmbox\n\nThe server"
  //      Detects sentence boundary via lowercase→Uppercase-lowercase transition.
  //      Only fires on heading lines (^#{1,6}) to avoid false positives in prose.
  result = result.replace(/^(#{1,6}\s+.+?[a-z])([A-Z][a-z])/gm, "$1\n\n$2");

  // 4. Split bold text acting as section headers from preceding prose.
  //    "text**Section Title**" → "text\n\n**Section Title**"
  //    Handles both uppercase and lowercase bold starts after headings/prose.
  result = result.replace(/([a-z0-9).\]"':])(\*\*[A-Za-z])/g, "$1\n\n$2");

  // 5. Split inline list items from preceding text.
  //    "text- Item" → "text\n- Item"
  //    Only when - follows word-ending chars and the item starts with uppercase/bold/tilde.
  //    Avoids splitting hyphenated words ("high-performance") by requiring list-item-like start.
  result = result.replace(/([a-zA-Z0-9).>\]"'`:])- (\*\*|[A-Z~`])/g, "$1\n- $2");

  // 5.5. Split inline numbered list items from preceding text.
  //      "either:1. The SSH" → "either:\n1. The SSH"
  //      "text2. Second item" → "text\n2. Second item"
  result = result.replace(/([a-zA-Z0-9).\]"':])(\d+\.\s+[A-Z])/g, "$1\n$2");

  // 5.6. Ensure blank line before table start glued to preceding text.
  //      "servers:| Server | IP |" → "servers:\n\n| Server | IP |"
  //      Only fires when a word/punctuation char is immediately before the first pipe.
  //      Excludes spaces and pipes to avoid splitting inside existing table cells.
  result = result.replace(/([a-zA-Z0-9).\]"'`:])(\|\s*\w+\s*\|)/g, "$1\n\n$2");

  // 5.7. Split concatenated markdown table rows.
  //      "| col1 | col2 || val1 | val2 |" → "| col1 | col2 |\n| val1 | val2 |"
  //      In standard markdown, || never appears — tables have rows on separate lines.
  //      Concatenated || only occurs when the model omits newlines between table rows.
  //      Lookahead ensures we're in a table context (dash, space, colon, or alphanumeric).
  result = result.replace(/\|\|(?=[-\s:|A-Za-z\d])/g, "|\n|");

  // 6. Ensure blank line before OPENING code fences (those with a language identifier).
  //    "text\n```mermaid" → "text\n\n```mermaid"
  //    Only matches fences followed by a word char to avoid touching CLOSING fences
  //    (``` alone), which would insert blank lines inside code blocks and break mermaid.
  result = result.replace(/([^\n])\n(```\w)/g, "$1\n\n$2");
  // "text```mermaid" (no newline at all) → "text\n\n```mermaid"
  result = result.replace(/([^\n`])(```\w)/g, "$1\n\n$2");

  // 7. Ensure blank line after closing code fences.
  //    "```\n## Header" → "```\n\n## Header"
  //    Only matches bare ``` followed by markdown structural elements (headers, lists,
  //    bold) to avoid false positives on opening fences without a language identifier.
  result = result.replace(/(```)\n([#\-*>])/g, "$1\n\n$2");

  // 8. Fix code fence language identifier running into content.
  //    "```mermaidmindmap root" → "```mermaid\nmindmap root"
  result = result.replace(FENCE_LANG_RE, "```$1\n$2");

  // 8.5. Repair missing newlines inside code blocks — weak LLMs sometimes
  //      concatenate statements without line breaks (e.g., "import osimport sys").
  result = repairCodeNewlines(result);

  // 9. Fix missing space after sentence-ending periods.
  //    "running.I'm" → "running. I'm"
  //    Only when preceded by 2+ lowercase letters (avoids abbreviations like U.S.A).
  result = result.replace(/([a-z]{2})\.([A-Z])/g, "$1. $2");

  // 10. Collapse excessive blank lines (4+ newlines → 3, i.e. double blank line max)
  result = result.replace(/\n{4,}/g, "\n\n\n");

  return result;
}

// ---------------------------------------------------------------------------
// URL auto-linker — converts bare https?:// URLs to markdown links so that
// Streamdown renders them as clickable <a> tags (its GFM bundle does NOT
// include gfmAutolinkLiteral). Code-block and inline-code aware.
// ---------------------------------------------------------------------------

/** Match bare http(s) URLs. Greedy — post-processing trims trailing punctuation. */
const BARE_URL_RE = /https?:\/\/[^\s<>\[\]"`]+/g;

/** Strip trailing punctuation, respecting balanced parentheses (Wikipedia URLs). */
function trimUrl(url: string): string {
  // Strip trailing punctuation chars (but not closing parens yet)
  let u = url.replace(/[.,;:!?'"\\]+$/, "");
  // Strip unmatched trailing closing parens
  while (u.endsWith(")")) {
    const opens = (u.match(/\(/g) || []).length;
    const closes = (u.match(/\)/g) || []).length;
    if (closes > opens) u = u.slice(0, -1);
    else break;
  }
  return u;
}

/**
 * Auto-link bare URLs in a prose segment.
 * Preserves existing markdown links by replacing them with placeholders first,
 * so URLs inside `[text with https://...](url)` are never touched.
 */
function autolinkSegment(text: string): string {
  // 1. Stash existing markdown links/images to prevent double-wrapping
  const stash: string[] = [];
  const safe = text.replace(/!?\[[^\]]*\]\([^)]*\)/g, (m) => {
    stash.push(m);
    return `\x00LINK${stash.length - 1}\x00`;
  });

  // 2. Replace bare URLs
  const linked = safe.replace(BARE_URL_RE, (raw) => {
    const url = trimUrl(raw);
    if (!url || url === "https://" || url === "http://") return raw;
    return `[${url}](${url})` + raw.slice(url.length);
  });

  // 3. Restore stashed links
  return linked.replace(/\x00LINK(\d+)\x00/g, (_, i) => stash[Number(i)]);
}

/**
 * Convert bare `https?://` URLs into `[url](url)` markdown links.
 *
 * Skips:
 * - Lines inside fenced code blocks (``` ... ```)
 * - Text inside inline code spans (` ... `)
 * - URLs already in markdown link syntax `[text](url)`
 *
 * Runs on every render (including streaming), so it must be fast.
 */
export function autolinkUrls(md: string): string {
  if (!md) return md;

  let inCodeBlock = false;
  const lines = md.split("\n");

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trimStart();

    // Toggle code fence state (``` with optional language identifier)
    if (trimmed.startsWith("```")) {
      inCodeBlock = !inCodeBlock;
      continue;
    }

    // Skip lines inside code blocks
    if (inCodeBlock) continue;

    // Skip lines with no URL (fast path — avoids split/join overhead)
    if (!lines[i].includes("://")) continue;

    // Split on inline code spans, only transform prose segments
    const parts = lines[i].split(/(`[^`]+`)/g);
    let changed = false;
    for (let j = 0; j < parts.length; j++) {
      // Odd indices are inline code — skip
      if (j % 2 === 1) continue;
      const replaced = autolinkSegment(parts[j]);
      if (replaced !== parts[j]) {
        parts[j] = replaced;
        changed = true;
      }
    }
    if (changed) lines[i] = parts.join("");
  }

  return lines.join("\n");
}
