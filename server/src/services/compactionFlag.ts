/**
 * Module-level compaction mode flag.
 *
 * Tracks whether the chat orchestrator is currently running Layers 1+2
 * compaction. During this window the LLM slot is free for a short
 * summarization call (used by summarizerService.summarizeLocal).
 *
 * A counter (not boolean) handles concurrent requests safely.
 *
 * Extracted from llamaManager.ts to decouple compaction tracking from
 * process lifecycle management.
 */

let _compactionCount = 0;

export function setCompactionMode(active: boolean): void {
  _compactionCount += active ? 1 : -1;
  if (_compactionCount < 0) _compactionCount = 0;
}

export function isCompactionMode(): boolean {
  return _compactionCount > 0;
}
