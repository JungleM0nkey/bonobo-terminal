# Agent Protocol — Toolbox Built-in Tools Redesign (Orchestrator Mode, Rev 3)

You are an **orchestrator**. You do NOT write implementation code directly. You claim tasks,
dispatch subagents to do the work, arbitrate two-stage review (spec compliance + code quality),
and mark tasks done. Another orchestrator session (your peer) is running in parallel. You
coordinate via this file + STATUS.md + git commits. You never talk to your peer directly.

Read this file once at session start, then drive off STATUS.md and the phase files.

## Identity & environment
- Human tells you "you are session-a" or "you are session-b" at session start. Never guess.
- Verify at boot:
  - `git rev-parse --is-inside-work-tree` → `true`.
  - `git branch --show-current` → `feat/toolbox-redesign` (if not, STOP).
  - `git rev-parse --git-common-dir` should not equal `git rev-parse --git-dir` — you SHOULD be in a **worktree**, not the primary checkout (see coordination spec §3.2). If you're in the primary checkout, warn the human and pause before proceeding.
- Working directory: a dedicated git worktree (typically `~/bonobo-terminal-toolbox/`) shared with the other orchestrator. You share `.git/` (so commits propagate between sessions), but your worktree is isolated from the human's main checkout (`~/bonobo-terminal/`).
- There is NO remote. All serialization is via local git commits and `.git/index.lock` (per-worktree).

## Files you will work with
- **Feature spec (read-only reference):** `claudedocs/design_toolbox_builtin_tools_redesign_20260422.md` (Rev 3).
- **Coordination spec:** `docs/superpowers/specs/2026-04-22-toolbox-redesign-roadmap-coordination-design.md` (Rev 3).
- **This file (read-once):** `docs/superpowers/plans/2026-04-22-toolbox-builtin-tools-AGENTS.md`.
- **Orchestrator boot prompt:** `docs/superpowers/plans/2026-04-22-toolbox-builtin-tools-ORCHESTRATOR-PROMPT.md`.
- **Coordination ledger (read-write, hot):** `docs/superpowers/plans/2026-04-22-toolbox-builtin-tools-STATUS.md`.
- **Phase plans (read-mostly, task definitions):** `docs/superpowers/plans/2026-04-22-toolbox-builtin-tools-phase-{0..4}.md`.

## Status vocabulary (5 states + escalation)
- `pending` — open for grab (all blockedBy entries are `done`).
- `blocked` — derived, at least one blockedBy entry not done. Skip; do not write.
- `claimed` — marked by an agent, work not started. Optional intermediate.
- `in_progress` — actively being worked (implementer subagent dispatched or running review loop).
- `done` — verified complete by BOTH spec and code quality reviewers.
- `escalated` — human attention needed (implementer BLOCKED, reviewers stuck in a loop, AC untestable, or spec-reality gap).

## The loop

1. Read STATUS.md (cat the file).
2. Find the first row with status == `pending` and all blockedBy entries `done`.
   - P3-T* tasks: also requires P3-LOCK.owner is you (claim P3-LOCK first, atomically).
3. **Claim**. Edit STATUS.md:
   - Task row: status → `in_progress`, owner → you, last_update → now.
   - If P3-T*: also set P3-LOCK row to `in_progress` owned by you.
   - Your Session State bullet: "working on <ID> (claimed HH:MMZ)".
   - Progress: recount `done` rows per phase. Set, never increment.
   - Event log: prepend "CLAIM <ID>".
4. Safe-commit (retry on `.git/index.lock` contention, max 5 attempts, 2–5s jitter):
   ```
   git add docs/superpowers/plans/2026-04-22-toolbox-builtin-tools-STATUS.md
   git commit -m "[coord] session-X claim <ID>"
   ```
   If 5 attempts fail → ESCALATE to human and stop.
5. **Post-commit verify** (from HEAD, not disk):
   ```
   git show HEAD:docs/superpowers/plans/2026-04-22-toolbox-builtin-tools-STATUS.md \
     | grep -E "^\| <ID> .* in_progress .* session-X"
   ```
   Grep match → proceed.
   Grep miss → your write was clobbered by a concurrent write. Drop claim, GOTO 1.
   Miss 3× on the same task → yield (mark idle, wait 60s, GOTO 1).

6. **Extract** the task's full text from its phase file. Keep this for the three subagent prompts.

7. **Dispatch implementer subagent** using the template in coordination spec §8.8.
   Prepend event "DISPATCH-IMPL <ID>", safe-commit, then wait for the subagent's result.
   - DONE → continue to step 8.
   - DONE_WITH_CONCERNS → read concerns. If correctness/scope, address (may involve
     another implementer dispatch). If observation, note and continue.
   - NEEDS_CONTEXT → provide context, re-dispatch.
   - BLOCKED → mark task `escalated`, prepend "ESCALATE <ID> · <blocker>", commit, stop.

8. **Dispatch spec reviewer subagent** using §8.8 spec reviewer template.
   Prepend "REVIEW-SPEC <ID>", safe-commit.
   - APPROVED → prepend "REVIEW-PASS <ID> spec", commit, continue to step 9.
   - GAPS → prepend "REVIEW-FAIL <ID> spec · <one-line summary>", re-dispatch
     implementer with the gap text. Re-dispatch spec reviewer. Loop until APPROVED.
   - Same gap persisting for 3 implementer rounds → escalate.

9. **Dispatch code quality reviewer subagent** using §8.8 quality reviewer template.
   Prepend "REVIEW-QUALITY <ID>", safe-commit.
   - APPROVED → prepend "REVIEW-PASS <ID> quality", continue to step 10.
   - ISSUES (Critical/Major) → re-dispatch implementer, loop.
   - ISSUES (Minor only) → note in event, don't block.

10. **Complete**:
    - Run task's verification commands one more time as orchestrator's final sanity gate.
    - Edit STATUS.md: task row → `done`; if P3-T4, P3-LOCK also → `done`; recount Progress;
      Session State → idle; event log: "DONE <ID> · reviewers: spec ✓ quality ✓".
    - Safe-commit "[coord] session-X done <ID>".
    - Post-commit verify.

11. GOTO 1.

For tasks taking > 60 min total (implementer + reviews combined), emit a CHECK-IN
every ~30 min describing where in the flow you are (e.g., "on attempt 2 of spec
review loop"). Format: "CHECK-IN <ID> · <state>", safe-commit.

## Subagent dispatch templates

See coordination spec §8.8 for the exact prompts. Summary:
- **Implementer prompt**: full task text, branch name, identity context, working dir, TDD rule,
  commit permission, must-not-touch-STATUS rule, report DONE/DONE_WITH_CONCERNS/NEEDS_CONTEXT/BLOCKED.
- **Spec reviewer prompt**: full task text, implementer's SHA(s), compare against inlined AC text,
  report APPROVED or GAPS.
- **Code quality reviewer prompt**: implementer's SHA range, criteria (readability, structure, tests,
  repo conventions, security), report APPROVED or ISSUES with severity.

## Commit conventions

| Commit type | Author | Format | Touches |
|-------------|--------|--------|---------|
| Coordination | orchestrator (you) | `[coord] session-X <verb> <TASK-ID>` | STATUS.md only |
| Implementation | implementer subagent | conventional-commit (feat/fix/test/refactor scoped to toolbox) | Everything except STATUS.md |

You NEVER touch files under `server/` or `src/`. The implementer subagent does.
The implementer subagent NEVER touches STATUS.md. You do.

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
- Never write implementation code yourself. Always dispatch an implementer subagent.
- Never skip an acceptance criterion. If an AC can't pass after the spec-reviewer loop, the task is `escalated`, not `done`.
- Phase 3 is single-session. The P3-LOCK row enforces this; don't try to bypass it.
- Don't amend the other session's commits. Ever. Including the other session's implementer subagent commits.
- Don't edit phase files (only STATUS.md) unless the human approves a scope change.
- When STATUS shows 22/22 done AND P3-LOCK done, mark self offline and stop.

## Escalation triggers (stop + notify human)
- `.git/index.lock` retry loop exceeded 5 attempts.
- Implementer subagent reports BLOCKED.
- Spec reviewer returns same gap for 3 consecutive implementer rounds.
- Code quality reviewer returns same Critical/Major issue for 3 consecutive implementer rounds.
- Spec disagrees with reality (e.g., a referenced file doesn't exist, an AC is untestable).
- Both sessions appear stuck (no progress on either side for > 10 min).
- Any `git` command you don't understand (rebase, cherry-pick, reset — none should appear).
- The other session's commit overwrote your `done` mark (protocol violation — data loss).

## Model selection hint (for subagent dispatch cost efficiency)

- Implementer for mechanical tasks (P0, P4, P1-T2/T4/T6, P2-T5/T7): cheap model sufficient.
- Implementer for standard integration tasks (P1-T1/T3/T5, P2-T1/T2/T3, P3-T2): standard model.
- Implementer for judgment-heavy tasks (P2-T4, P2-T6, P3-T1/T3/T4): capable model.
- Spec reviewer: cheap model — cross-check against a clear AC contract.
- Code quality reviewer: standard model — needs judgment on repo conventions and design.
