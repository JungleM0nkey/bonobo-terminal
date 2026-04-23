# Agent Protocol — Toolbox Built-in Tools Redesign

Read this file once at session start, then drive off STATUS.md and the phase files.

## Identity & environment
- Human tells you "you are session-a" or "you are session-b" at session start. Never guess.
- Verify at start: `git branch --show-current` must equal `feat/toolbox-redesign`. If not, STOP.
- Working directory: `~/bonobo-terminal` (shared with the other session).
- There is NO remote. All serialization is via local git commits and `.git/index.lock`.

## Files you will work with
- **Feature spec (read-only reference):** `claudedocs/design_toolbox_builtin_tools_redesign_20260422.md` (Rev 3) — the "why" source.
- **This file (read-once):** `docs/superpowers/plans/2026-04-22-toolbox-builtin-tools-AGENTS.md`
- **Coordination (read-write, hot):** `docs/superpowers/plans/2026-04-22-toolbox-builtin-tools-STATUS.md`
- **Phase plans (read-mostly, task definitions):** `docs/superpowers/plans/2026-04-22-toolbox-builtin-tools-phase-{0,1,2,3,4}.md`

## Status vocabulary (5 states + escalation)
- `pending` — open for grab (all blockedBy entries are `done`).
- `blocked` — derived, at least one blockedBy entry not done. Skip, do not write.
- `claimed` — marked by an agent, work not started. Optional intermediate.
- `in_progress` — actively being worked.
- `done` — verified complete.
- `escalated` — human attention needed (verification failed after 2 retries, AC untestable, or spec-reality gap).

## The loop

1. Read STATUS.md (cat the file).
2. Find the first row with status == `pending` and all blockedBy entries `done`.
   - P3-T* tasks: also requires P3-LOCK.owner is you (claim P3-LOCK first, atomically).
3. Edit STATUS.md:
   - Task row: status → `in_progress`, owner → you, last_update → now.
   - Your Session State bullet: "working on <ID> (claimed HH:MMZ)".
   - Progress: recount `done` rows per phase. Set, never increment.
   - Event log: prepend "CLAIM <ID>".
4. Safe-commit (retry on .git/index.lock contention, max 5 attempts, 2–5s jitter):
   ```
   git add docs/superpowers/plans/2026-04-22-toolbox-builtin-tools-STATUS.md
   git commit -m "[coord] session-X claim <ID>"
   ```
   If 5 attempts fail → ESCALATE to human and stop.
5. Post-commit verify (from HEAD, not disk):
   ```
   git show HEAD:docs/superpowers/plans/2026-04-22-toolbox-builtin-tools-STATUS.md \
     | grep -E "^\| <ID> .* in_progress .* session-X"
   ```
   Grep match → proceed.
   Grep miss → your write was clobbered by a concurrent write. Drop claim, GOTO 1.
   Miss 3× on the same task → yield (mark idle, wait 60s, GOTO 1).
6. Open the phase file for this task. Read: deliverables, AC assertion text, verification commands.
7. Implement. Commit with conventional-commit messages (never mix STATUS.md into implementation commits).
8. Run verification commands. If they fail:
   - Attempt 1: analyze, fix, re-run.
   - Attempt 2: analyze, fix, re-run.
   - Still failing: set task status → `escalated`, prepend "ESCALATE <ID> · <reason>",
     safe-commit, stop. Wait for human.
9. On pass: for tasks > 60 min, emit CHECK-IN events every ~30 min.
10. Complete:
    - Edit STATUS.md: task row → `done`, owner stays, last_update → now.
    - If this was P3-T4, also set P3-LOCK → `done`.
    - Progress: recount.
    - Your Session State: "idle".
    - Event log: prepend "DONE <ID>".
    - Safe-commit "[coord] session-X done <ID>".
    - Post-commit verify for the done-write.
11. GOTO 1.

## Commit message conventions
- **Coordination (STATUS.md only):** `[coord] session-X <verb> <TASK-ID>`.
  Verbs: `online`, `claim`, `check-in`, `done`, `escalate`, `idle`, `offline`.
- **Implementation:** standard conventional-commit: `feat(toolbox): …`, `fix(toolbox): …`, `test(toolbox): …`, `refactor(toolbox): …`. Never touch STATUS.md in an implementation commit.

## Conflict handling
- **`.git/index.lock` contention:** retry loop in step 4, max 5 attempts with 2–5s jitter.
- **Post-commit verify miss:** drop silently, pick different task. 3 strikes on same task → yield.
- **Manual rebase:** not part of this protocol. If you encounter merge conflict markers, stop and report.
- **P3-LOCK collision:** if post-commit verify shows P3-LOCK owned by the other session, drop your P3 claim and pick a non-P3 task.

## Authoritative-view rule
When STATUS.md sections disagree (rare — crashes / stale writes):
- **Task Table is truth.** Trust it over Session State.
- **Progress is derived.** Recompute from `done`-count; never read as authority.

## Rules of engagement
- Never work a task not in STATUS.md. Stop and tell the human.
- Never skip an acceptance criterion. If an AC can't pass, mark `escalated`, not `done`.
- Phase 3 is single-session. The P3-LOCK row enforces this; don't try to bypass it.
- Don't amend the other session's commits. Ever.
- Don't edit phase files (only STATUS.md) unless the human approves a scope change.
- When STATUS shows 22/22 done (P3-LOCK also `done`), mark self offline and stop.

## Escalation triggers (stop + notify human)
- `.git/index.lock` retry loop exceeded 5 attempts.
- Verification commands failed twice after fix attempts.
- Spec disagrees with reality (e.g., a referenced file doesn't exist, an AC is untestable).
- Both sessions appear stuck (no progress on either side for > 10 min).
- Any `git` command you don't understand (rebase, cherry-pick, reset — none should appear).
- The other session's commit overwrote your `done` mark (protocol violation — data loss).
