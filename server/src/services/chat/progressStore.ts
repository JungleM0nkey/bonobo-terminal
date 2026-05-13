/**
 * Per-conversation progress scratchpad written by the `update_progress`
 * meta-tool (Phase F of docs/roadmaps/2026-05-11-orchestrator-multi-step-finish-rate.md).
 *
 * The orchestrator splices the latest entry into the system prompt at the
 * start of each round so the model can see its own running plan without
 * scrolling back through tool results. The synthesis manifest also pulls
 * from here when present.
 *
 * Fields are capped at 500 chars apiece to keep prompt overhead bounded even
 * when a chatty model writes verbose notes.
 */

const FIELD_CHAR_CAP = 500;
const LIST_ITEM_CAP = 24;

export interface ProgressEntry {
  done: string[];
  remaining: string[];
  note?: string;
  /** Wall-clock ms when this entry was last touched (debug only). */
  updatedAt: number;
}

const store = new Map<string, ProgressEntry>();

function clampList(items: unknown): string[] {
  if (!Array.isArray(items)) return [];
  const cleaned: string[] = [];
  for (const raw of items) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    cleaned.push(trimmed.length > FIELD_CHAR_CAP ? trimmed.slice(0, FIELD_CHAR_CAP) + "…" : trimmed);
    if (cleaned.length >= LIST_ITEM_CAP) break;
  }
  return cleaned;
}

function clampNote(note: unknown): string | undefined {
  if (typeof note !== "string") return undefined;
  const trimmed = note.trim();
  if (!trimmed) return undefined;
  return trimmed.length > FIELD_CHAR_CAP ? trimmed.slice(0, FIELD_CHAR_CAP) + "…" : trimmed;
}

/** Record or merge a progress entry for the given conversation. */
export function setProgress(
  conversationId: string,
  patch: { done?: unknown; remaining?: unknown; note?: unknown },
): ProgressEntry {
  const existing = store.get(conversationId);
  const next: ProgressEntry = {
    done: patch.done !== undefined ? clampList(patch.done) : existing?.done ?? [],
    remaining:
      patch.remaining !== undefined ? clampList(patch.remaining) : existing?.remaining ?? [],
    note: patch.note !== undefined ? clampNote(patch.note) : existing?.note,
    updatedAt: Date.now(),
  };
  store.set(conversationId, next);
  return next;
}

export function getProgress(conversationId: string): ProgressEntry | undefined {
  return store.get(conversationId);
}

export function clearProgress(conversationId: string): void {
  store.delete(conversationId);
}

/** Render the entry as a markdown block suitable for system-prompt injection.
 *  Returns "" when there is nothing to report. */
export function formatProgressBlock(entry: ProgressEntry | undefined): string {
  if (!entry) return "";
  if (entry.done.length === 0 && entry.remaining.length === 0 && !entry.note) {
    return "";
  }
  const lines: string[] = ["## Current Progress (you wrote this earlier in this turn)"];
  if (entry.done.length) {
    lines.push("Done:");
    for (const d of entry.done) lines.push(`  - ${d}`);
  }
  if (entry.remaining.length) {
    lines.push("Remaining:");
    for (const r of entry.remaining) lines.push(`  - ${r}`);
  }
  if (entry.note) {
    lines.push(`Note: ${entry.note}`);
  }
  return lines.join("\n");
}
