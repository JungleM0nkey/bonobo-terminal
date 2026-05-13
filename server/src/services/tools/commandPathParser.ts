/**
 * commandPathParser.ts (Phase B2, 2026-05-13)
 *
 * Pure helper that classifies a single shell command as a known pure-read of
 * a single file (so the per-request read cache can canonicalize
 * `exec_command("cat /x")` to the same key as `read_file({path: "/x"})`),
 * or as a heredoc-style overwrite-write (for Phase C2's write dedup).
 *
 * Conservative by design: when in doubt, returns null and lets the call
 * through. False negatives are acceptable; false positives are not (they
 * would suppress a real disk operation behind a receipt).
 *
 * Why a custom parser instead of a real shell parser:
 * - Models emit a tiny set of patterns we care about (cat/head/tail/wc/sed/less/more).
 * - A full shell parser is heavy, and we only need to reject anything we don't
 *   understand. Pipes, redirections, substitutions, chains, and globs all
 *   short-circuit to null.
 */

export type CommandPathResult =
  | { kind: "read"; path: string; lineRange?: { start: number; end: number } }
  | { kind: "write-heredoc"; path: string; content: string };

const READ_COMMANDS = new Set(["cat", "head", "tail", "wc", "less", "more"]);

/** Characters that signal shell behavior we don't model. If any appear
 *  outside a recognized heredoc, the parser bails. */
const DANGEROUS_CHARS = ["|", "&", ";", "<", ">", "$", "`", "*", "?"];

function hasShellSpecials(s: string): boolean {
  for (const ch of DANGEROUS_CHARS) {
    if (s.includes(ch)) return true;
  }
  return false;
}

/**
 * Strip a leading `-flag` or `-flag value` from the tokens, returning the
 * remaining args. Used by head/tail/wc to drop their optional `-n N` etc.
 * Conservative: only strips short single-letter flags, no `--long` flags.
 */
function stripLeadingFlag(tokens: string[]): string[] {
  if (tokens.length === 0) return tokens;
  const first = tokens[0];
  if (!first.startsWith("-")) return tokens;
  if (first.startsWith("--")) return tokens; // bail on long flags we don't model
  // Numeric short flag values (e.g. `-n 50`) take a single arg.
  // Common: head/tail support `-n50`, `-n 50`, `-c10`.
  // We only handle `-n N` / `-c N` / `-l` / `-w` shapes.
  const flagBody = first.slice(1);
  if (/^[a-zA-Z]\d+$/.test(flagBody)) {
    // glued form: -n50
    return tokens.slice(1);
  }
  if (/^[a-zA-Z]$/.test(flagBody) && tokens.length >= 2 && /^\d+$/.test(tokens[1])) {
    // separated form: -n 50
    return tokens.slice(2);
  }
  if (/^[a-zA-Z]+$/.test(flagBody)) {
    // bare letter flag(s): -l, -lw
    return tokens.slice(1);
  }
  // anything else (e.g. `-i` in `sed -i`) -> bail
  return [];
}

/**
 * Tokenize on whitespace, respecting single-quoted strings (no escape handling
 * — if the model is doing anything cleverer than `'A,Bp'` we'd rather bail).
 */
function simpleTokenize(s: string): string[] {
  const out: string[] = [];
  let buf = "";
  let inSingle = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "'") {
      inSingle = !inSingle;
      continue;
    }
    if (!inSingle && /\s/.test(ch)) {
      if (buf) {
        out.push(buf);
        buf = "";
      }
      continue;
    }
    buf += ch;
  }
  if (buf) out.push(buf);
  return out;
}

function parseSed(rest: string): CommandPathResult | null {
  // Expected shapes:
  //   sed -n 'A,Bp' <path>
  //   sed -n A,Bp <path>          (no quotes — rare but tolerable)
  // We require -n + a range expression. Anything else (substitution,
  // in-place edits, addresses without `p`) -> null.
  const tokens = simpleTokenize(rest);
  if (tokens.length < 3) return null;
  if (tokens[0] !== "-n") return null;
  const rangeExpr = tokens[1];
  const rangeMatch = rangeExpr.match(/^(\d+),(\d+)p$/);
  if (!rangeMatch) return null;
  if (tokens.length !== 3) return null;
  const path = tokens[2];
  if (path.startsWith("-")) return null;
  return {
    kind: "read",
    path,
    lineRange: {
      start: parseInt(rangeMatch[1], 10),
      end: parseInt(rangeMatch[2], 10),
    },
  };
}

/**
 * Match a heredoc-style write:
 *   cat > /path <<'DELIM'  ...body...  DELIM
 *   tee /path <<DELIM      ...body...  DELIM
 *   tee -a /path           (append → not an overwrite, return null)
 */
function parseHeredocWrite(cmd: string): CommandPathResult | null {
  // cat > path or tee path forms. Append (>>) and tee -a are rejected.
  // Header regex captures (1) tool, (2) operator (> for cat, empty for tee),
  // (3) path, (4) delimiter.
  const catHeader = cmd.match(
    /^\s*cat\s+(>>?)\s*(\S+)\s*<<\s*['"]?([A-Za-z0-9_]+)['"]?\s*\n([\s\S]*?)\n\3\s*$/,
  );
  if (catHeader) {
    if (catHeader[1] !== ">") return null; // append not a full overwrite
    return { kind: "write-heredoc", path: catHeader[2], content: catHeader[4] };
  }

  const teeHeader = cmd.match(
    /^\s*tee\s+(-a\s+)?(\S+)\s*<<\s*['"]?([A-Za-z0-9_]+)['"]?\s*\n([\s\S]*?)\n\3\s*$/,
  );
  if (teeHeader) {
    if (teeHeader[1]) return null; // tee -a is append
    return { kind: "write-heredoc", path: teeHeader[2], content: teeHeader[4] };
  }

  return null;
}

/**
 * Parse a single shell command string. Returns a classification record on
 * recognized patterns, or null when the command is anything else.
 */
export function parseCommandPath(cmd: string): CommandPathResult | null {
  if (!cmd || !cmd.trim()) return null;

  // Try heredoc-write first: it intentionally contains `>` / `<<` which the
  // read parser would otherwise reject via DANGEROUS_CHARS.
  const heredoc = parseHeredocWrite(cmd);
  if (heredoc) return heredoc;

  // For pure-read commands, the body must NOT contain shell specials.
  const trimmed = cmd.trim();
  if (hasShellSpecials(trimmed)) return null;

  const firstSpace = trimmed.search(/\s/);
  const head = firstSpace === -1 ? trimmed : trimmed.slice(0, firstSpace);
  const rest = firstSpace === -1 ? "" : trimmed.slice(firstSpace + 1);

  if (head === "sed") return parseSed(rest);

  if (!READ_COMMANDS.has(head)) return null;

  const tokens = simpleTokenize(rest);
  const argTokens = stripLeadingFlag(tokens);

  // Exactly one path arg. Multi-arg cat (`cat a b`) and globs already
  // short-circuited via DANGEROUS_CHARS handle `*`.
  if (argTokens.length !== 1) return null;
  const path = argTokens[0];
  if (!path || path.startsWith("-")) return null;

  return { kind: "read", path };
}
