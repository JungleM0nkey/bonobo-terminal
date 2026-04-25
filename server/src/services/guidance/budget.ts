/**
 * Shared guidance budget enforcer. Spec §4.4 + §7.3.
 *
 * Two sources of per-turn guidance:
 *   - Built-in task patterns (trusted) → ## Task Guide
 *   - Imported skill bodies (advisory) → ## Imported Skills
 *
 * Total ≤ 1200 tok. Built-ins fill first (priority floor up to 600 tok),
 * skills fill remaining headroom up to 600 tok. Skills truncate tail-first
 * by caller's order (retrieval score desc). Oversized items truncate at
 * last newline and append ellipsis.
 */

const CHARS_PER_TOKEN = 3.5;
export const TASK_PATTERN_CAP_CHARS = Math.floor(600 * CHARS_PER_TOKEN);
export const SKILL_CAP_CHARS = Math.floor(600 * CHARS_PER_TOKEN);
export const GUIDANCE_TOTAL_CAP_CHARS = Math.floor(1200 * CHARS_PER_TOKEN);

export interface BudgetResult {
  taskPatternSection: string[];
  skillSection: string[];
}

// Ellipsis suffix appended when truncating. Length included in budget math.
const ELLIPSIS = "\n…";

function truncateAtNewline(s: string, maxChars: number): string {
  if (s.length <= maxChars) return s;
  // Reserve space for the ellipsis suffix so the final string fits within maxChars.
  const cutBudget = maxChars - ELLIPSIS.length;
  if (cutBudget <= 0) return "";
  const cut = s.slice(0, cutBudget);
  const lastNewline = cut.lastIndexOf("\n");
  const base = lastNewline > 0 ? cut.slice(0, lastNewline) : cut;
  return base + ELLIPSIS;
}

export function enforceGuidanceBudget(
  taskPatterns: string[],
  skillBodies: string[],
): BudgetResult {
  const taskOut: string[] = [];
  let taskUsed = 0;
  for (const pattern of taskPatterns) {
    const remaining = TASK_PATTERN_CAP_CHARS - taskUsed;
    if (remaining <= 0) break;
    const out = pattern.length > remaining ? truncateAtNewline(pattern, remaining) : pattern;
    if (out.length === 0) break;
    taskOut.push(out);
    taskUsed += out.length;
  }

  const skillBudget = Math.min(
    SKILL_CAP_CHARS,
    Math.max(0, GUIDANCE_TOTAL_CAP_CHARS - taskUsed),
  );
  const skillOut: string[] = [];
  let skillUsed = 0;
  for (const body of skillBodies) {
    const remaining = skillBudget - skillUsed;
    if (remaining <= 0) break;
    if (body.length > remaining) {
      // Truncation applies only when the item is the first one being considered
      // (i.e., no other skills have consumed budget yet). Later items that would
      // need truncation are simply dropped so that higher-scored (earlier) skills
      // are preserved intact.
      if (skillUsed > 0) break;
      const truncated = truncateAtNewline(body, remaining);
      if (truncated.length === 0 || truncated.length > remaining) break;
      skillOut.push(truncated);
      skillUsed += truncated.length;
    } else {
      skillOut.push(body);
      skillUsed += body.length;
    }
  }

  return { taskPatternSection: taskOut, skillSection: skillOut };
}
