# Toolbox Redesign — Roadmap Coordination Design

**Date:** 2026-04-22
**Status:** Revision 2 — post-expert-panel review
**Feature spec under coordination:** `claudedocs/design_toolbox_builtin_tools_redesign_20260422.md` (Revision 3)
**Coordination target:** two parallel opencode sessions sharing the `~/bonobo-terminal` working directory

## Revision History

- **Rev 1 (2026-04-22):** initial spec — task-claim backlog, STATUS.md, git-commit-as-claim.
- **Rev 2 (2026-04-22):** adversarial review found correctness bugs in the shared-dir git model. Fixed:
  - Removed `git pull`/`rebase` vocabulary (unreachable without a remote); replaced with `.git/index.lock` retry-with-backoff.
  - Specified post-commit verify reads `git show HEAD:...STATUS.md`, not `cat` (disk reads don't catch concurrent uncommitted writes).
  - Declared branch strategy explicitly (shared feature branch `feat/toolbox-redesign`).
  - Added P3-LOCK sentinel row to force merge conflict on any double-claim of P3.
  - Renamed ambiguous `blocked` escalation state → `escalated`; `blocked` is now derived-only.
  - Progress section is derived-only (never written).
  - Added verification-fail branch to §8.3 (retry-then-escalate).
  - Added post-commit verify 3-strikes escalation cap.
  - Inlined full AC assertion text into phase file template (self-contained phase files).
  - Expanded AGENTS.md template verbatim (no placeholders for writing-plans to guess).
  - Removed phase-level "entry criteria" from §9.2 (blockedBy is authoritative).
  - Declared Task Table authoritative over Session State (tie-breaker for stale state).
  - Added AC-B11 resolution (top-level "bun test pass" gate).
  - Added 3 BDD scenarios in new §14 exposing previously-implicit race windows.
  - Defined "opencode session" in §3.

---

## 1. Purpose

The Rev-3 design spec for the Built-in Tools section redesign contains ~25–35 hours of work across 5 phases. The human will run the implementation across **two opencode sessions in parallel**, both operating on the same working directory, both committing to `main`. The sessions are autonomous — no human sits between them interpreting handoffs.

This document specifies the **coordination scaffold** that lets those two sessions pick up work, know what the other is doing, and avoid stepping on each other without human arbitration.

---

## 2. Goals & Non-Goals

### Goals

- Both sessions can be prompted identically and derive their own behavior from shared files — no session-specific runbooks.
- Each session always knows what it can safely work on next, from reading STATUS.md alone.
- Every claim and completion is recorded in a machine-parseable, human-readable audit trail.
- Conflicts are loud (git commit rejection + STATUS.md diff) rather than silent (overwrites).
- Phase 3's "single-PR atomicity" requirement is honored — only one session works all of Phase 3.
- The human can inspect progress at a glance: "how much is done, who's doing what".

### Non-Goals

- **Not** building a general-purpose multi-agent orchestration framework. This is scoped to this one feature rollout.
- **Not** handling N ≥ 3 sessions. Exactly 2, named `session-a` and `session-b`.
- **Not** handling disconnected sessions across different machines or repos. Shared working directory is assumed.
- **Not** doing real-time communication between sessions. Coordination is via committed files; latency is seconds, not milliseconds.
- **Not** preventing all races. The post-commit-verify step catches the tiny residual race window; perfection isn't required.

---

## 3. Context

### 3.1 Terms

- **opencode session**: one interactive LLM agent instance running inside the `opencode` CLI tool. Each session has its own conversation context and issues shell commands in a specific working directory. Two sessions may share a working directory (this spec assumes they do).
- **shared working directory**: both sessions run in the same `~/bonobo-terminal` checkout. They see each other's filesystem writes in real time. There is **no remote** in play — git commits serialize only locally via `.git/index.lock`. All "push" / "pull" / "remote" concepts from the standard git workflow are irrelevant.
- **session identity**: each session is named `session-a` or `session-b`, assigned by the human at session start.

### 3.2 Branch strategy

Both sessions commit to a **shared feature branch** named `feat/toolbox-redesign`. The human creates this branch before spawning the sessions (see §10). Sessions never commit to `main`. At the end of the rollout, the human opens a single pull request from `feat/toolbox-redesign` into `main`.

Why a feature branch rather than `main`:
- Keeps `main` clean during the ~15-hour rollout.
- Enables a single review gate at PR time (catches any self-certification gaps — see §12 MF-1 risk).
- Allows clean rollback (`git branch -D feat/toolbox-redesign`) if the rollout is abandoned.

### 3.3 Feature scope under coordination

The Rev-3 feature spec (`claudedocs/design_toolbox_builtin_tools_redesign_20260422.md`) covers:

- 10 display categories for 42 built-in tools
- New `GET /api/toolbox/tools` endpoint
- New `server/src/config/toolDisplay.ts`, `server/src/config/builtinToolState.ts`, `server/src/types/toolDisplay.ts`
- 4 new React components: `ToolRow`, `ToolCategoryCard`, `ToolSchemaModal`, rewritten `BuiltinToolsSection`
- `SettingsDrawer` gains `refreshKey` + `profileError` state
- `toolRouter.ts` gains a disabled-list filter
- Full Playwright E2E suite + backend unit tests
- 5 phases (P0 through P4); Phase 5 is explicit future work.

All acceptance criteria (AC-B1..B14 backend, AC-F1..F17 frontend) are specified in §7 of that spec. Plan files reference those IDs rather than duplicating text.

---

## 4. Design — Parallelism Model

**Model: task-claim backlog.**

The roadmap is decomposed into ~22 atomic tasks, each 1–3 hours of work. Each session's loop: read STATUS.md → find next unblocked pending task → claim → work → complete. Dependencies are expressed explicitly in a `blockedBy` column.

Alternative models considered and rejected:
- **Domain split (backend vs frontend):** rejected because the frontend session would idle during Phase 1.
- **Phase pipeline with handoff:** rejected because Phase 2's 4 independent components are the biggest parallelism opportunity, and handoff boundaries constrain who can claim them.
- **N=3+ agents:** out of scope; this is a 2-agent design.

**Task granularity: medium** — one cohesive deliverable per task (a file + its tests, or a component + its CSS), averaging 1–3 hours. Finer granularity (~50 tasks) adds tracker churn without throughput gain at 2-agent scale; coarser (~10 tasks) makes mid-phase pickup hard.

**Expected parallelism profile:**
- **Phase 0** (3 tasks): ~30% parallel — one session idle most of the time.
- **Phase 1** (6 tasks): ~50% parallel — T1+T2 concurrent, T4+T5 concurrent, T6 floats.
- **Phase 2** (7 tasks): ~90% parallel — T1/T2/T3 fully independent; this is the sweet spot.
- **Phase 3** (4 tasks): serial — spec requires single-session single-PR atomicity.
- **Phase 4** (2 tasks): 50% — one task each.

Overall wall-clock reduction vs single session: ~40–50%.

---

## 5. Design — Task Decomposition

22 tasks total. IDs use `P{phase}-T{n}` format.

### Phase 0 — Categorization (3 tasks)

| ID | Title | Blocked By | Effort |
|----|-------|------------|--------|
| P0-T1 | Create `server/src/config/toolDisplay.ts` (categories, map, availability, cost) | — | 1–2 h |
| P0-T2 | Add `ALL_TOOL_DEFINITIONS` aggregate to `toolDefs/index.ts` + re-export from `toolDefinitions.ts` | — | 0.5 h |
| P0-T3 | Write `toolDisplay.test.ts` (AC-B1, AC-B14, availability derivation spot-checks) | P0-T1, P0-T2 | 1 h |

### Phase 1 — Backend API (6 tasks)

| ID | Title | Blocked By | Effort |
|----|-------|------------|--------|
| P1-T1 | Create `server/src/config/builtinToolState.ts` (cache + reset hook) | P0-T3 | 1 h |
| P1-T2 | Create `server/src/types/toolDisplay.ts` (EnrichedTool, response types) | P0-T3 | 0.5 h |
| P1-T3 | Add `GET /api/toolbox/tools` handler to `toolbox.ts` | P1-T1, P1-T2 | 1.5 h |
| P1-T4 | Write `builtinToolState.test.ts` (AC-B9 corrupt-JSON recovery) | P1-T1 | 0.5 h |
| P1-T5 | Write `toolboxTools.test.ts` (AC-B2..B5, B10, B13) | P1-T3 | 1.5 h |
| P1-T6 | Deprecation comment on `/system/tool-groups` + update CLAUDE.md API routes table | P0-T3 | 0.5 h |

### Phase 2 — Frontend viewer, toggles inert (7 tasks)

| ID | Title | Blocked By | Effort |
|----|-------|------------|--------|
| P2-T1 | `ToolRow.tsx` + CSS module (pure display, inert toggle) | P1-T3 | 2 h |
| P2-T2 | `ToolCategoryCard.tsx` + CSS module (collapsible wrapper) | P1-T3 | 1 h |
| P2-T3 | `ToolSchemaModal.tsx` + CSS module (eager CodeMirror, reactive lookup) | P1-T3 | 2 h |
| P2-T4 | Rewrite `BuiltinToolsSection.tsx` + CSS (fetch, filter, state machine; `apiFetch` direct) | P2-T1, P2-T2 | 3 h |
| P2-T5 | `SettingsDrawer.tsx` — add `refreshKey` state + prop threading | P2-T4 | 0.5 h |
| P2-T6 | Playwright suite `tests/e2e/toolbox-builtin-tools.spec.ts` (AC-F1..F8, F8b, F11..F13, F15) | P2-T3, P2-T4 | 2.5 h |
| P2-T7 | Delete old `GroupCard` inline code; audit CSS lint baseline | P2-T4 | 0.5 h |

### Phase 3 — Toggle activation + router filter (SINGLE-SESSION, 4 tasks)

**Constraint:** any session with a P3-T* task `in_progress` locks all remaining P3 tasks until done. The other session must skip Phase 3 work.

**Enforcement — P3-LOCK sentinel row.** STATUS.md contains a special row with `ID = P3-LOCK` that is **not** a real task but a coordination marker. A session wishing to work any P3 task **must first write its identity into P3-LOCK's owner field** before claiming any P3-T*. If two sessions attempt this simultaneously, they collide on the same row → guaranteed merge conflict → one loses (see §8.5.2). This is the belt-and-suspenders reinforcement of the §8.2 pre-claim check; the §8.2 check is informational, P3-LOCK is binding.

**Operational PR detail:** the owning session works P3-T1 → P3-T2 → P3-T3 → P3-T4 serially on the shared `feat/toolbox-redesign` branch, checks in after each task individually. The feature PR is opened at the end of the whole rollout (after P4-T2), not after P3-T4. STATUS.md tracks the 4 tasks separately for visibility.

| ID | Title | Blocked By | Effort |
|----|-------|------------|--------|
| P3-T1 | Router filter in `selectToolsWithMeta` + PUT handler orphan-stripping + `reloadDisabledTools()` call | P2-T6, P2-T7 | 2 h |
| P3-T2 | Backend tests `toolRouterDisabled.test.ts` + `toolboxPutValidation.test.ts` (AC-B6..B8, B12) | P3-T1 | 1.5 h |
| P3-T3 | Activate `ToolRow` toggle + optimistic PUT + rollback + R-E2 timer + refetch-on-focus in `BuiltinToolsSection` | P3-T1 | 2.5 h |
| P3-T4 | `SettingsDrawer.profileError` state + refactor `applyProfileToFrontend` + extend Playwright with AC-F9, F10, F14, F16, F17 | P3-T3 | 2 h |

### Phase 4 — Token cost display (2 tasks)

| ID | Title | Blocked By | Effort |
|----|-------|------------|--------|
| P4-T1 | Inline token cost span on `ToolRow` + CSS | P3-T4 | 1 h |
| P4-T2 | Token cost badge in `ToolSchemaModal` metadata row | P3-T4 | 1 h |

**Total:** 22 tasks. Single-session equivalent: **26–35 hours** (midpoint 30) — matches the feature spec §6 phase-summed estimate. With 2 sessions in parallel: **~15–18 hours** wall clock (reduction constrained by Phase 0 + Phase 3 serial bottlenecks).

Per-task effort estimates in the tables above are individual estimates that sum to ~25 hours at the low end; the 26–35 h range reflects realistic overhead (context switching, test-rerun, conflict resolution, spec re-reading). Agents should budget by the phase-level range, not by summing per-task low estimates.

---

## 6. Design — File Layout

All coordination files live in `docs/superpowers/plans/`. Seven files total:

```
docs/superpowers/plans/
  2026-04-22-toolbox-builtin-tools-STATUS.md       (read-write, hot — coordination surface)
  2026-04-22-toolbox-builtin-tools-AGENTS.md       (read-once at session start — protocol)
  2026-04-22-toolbox-builtin-tools-phase-0.md      (read-mostly — task definitions)
  2026-04-22-toolbox-builtin-tools-phase-1.md
  2026-04-22-toolbox-builtin-tools-phase-2.md
  2026-04-22-toolbox-builtin-tools-phase-3.md
  2026-04-22-toolbox-builtin-tools-phase-4.md
```

**Roles:**

- **Phase plan files** own their phase's full task list with deliverables, acceptance-criteria references, verification commands, and dependencies. Agents read to know *what* to do. Edited only when scope changes (rare).
- **STATUS.md** is the single coordination surface. Every claim, check-in, and completion edits this file. One source of truth for "what's left".
- **AGENTS.md** is an onboarding doc. Each session reads it once at start, then drives off STATUS.md + phase files.

The Rev-3 feature spec at `claudedocs/design_toolbox_builtin_tools_redesign_20260422.md` remains the authoritative "why" source. Plan files reference it for AC text rather than duplicating.

---

## 7. Design — STATUS.md Format

Single file, four sections. **All state is stored in the Task Table. Session State and Progress are derived (informational) views; only the Task Table has authoritative values.**

```markdown
# Toolbox Built-in Tools Redesign — STATUS

**Spec:** `claudedocs/design_toolbox_builtin_tools_redesign_20260422.md` (Revision 3)
**Coordination spec:** `docs/superpowers/specs/2026-04-22-toolbox-redesign-roadmap-coordination-design.md` (Revision 2)
**Branch:** `feat/toolbox-redesign`
**Started:** 2026-04-22
**Total tasks:** 22  (P0: 3 · P1: 6 · P2: 7 · P3: 4 · P4: 2)  +  P3-LOCK sentinel

---

## 1. Session State (informational — Task Table is authoritative)

- **Session A** — idle · last check-in 2026-04-22T17:45Z
- **Session B** — working on **P0-T2** (claimed 17:40Z, last update 17:42Z)

## 2. Progress (derived; recomputed on write by counting `done` rows in the Task Table)

- P0: 1/3 · P1: 0/6 · P2: 0/7 · P3: 0/4 · P4: 0/2
- **Total: 1/22 done**

## 3. Task Table (authoritative state)

| ID       | Phase | Title                                           | Status      | Owner      | Blocked By      | Last Update       |
|----------|-------|-------------------------------------------------|-------------|------------|-----------------|-------------------|
| P0-T1    | 0     | toolDisplay.ts                                  | done        | session-a  | —               | 2026-04-22T17:45Z |
| P0-T2    | 0     | ALL_TOOL_DEFINITIONS aggregate                  | in_progress | session-b  | —               | 2026-04-22T17:42Z |
| P0-T3    | 0     | toolDisplay.test.ts                             | pending     | —          | P0-T1, P0-T2    | —                 |
| ...      |       |                                                 |             |            |                 |                   |
| P3-LOCK  | 3     | **SENTINEL — must be owned to work any P3-T***  | pending     | —          | P2-T6, P2-T7    | —                 |

## 4. Event Log (append-only, newest first)

- 2026-04-22T17:45Z · session-a · DONE P0-T1 · "All 3 AC cases green."
- 2026-04-22T17:42Z · session-b · CHECK-IN P0-T2 · "Aggregate built; writing test next."
- 2026-04-22T17:40Z · session-b · CLAIM P0-T2
- 2026-04-22T17:30Z · session-a · CLAIM P0-T1
```

### 7.1 Status vocabulary (5 values + 1 escalation state)

| Status | Writable? | Meaning |
|--------|-----------|---------|
| `pending` | derived | Unclaimed and all `blockedBy` entries are `done`. Open for grab. |
| `blocked` | derived | At least one entry in `blockedBy` is not yet `done`. Agents skip. **Never written by agents** — recomputed from the table. |
| `claimed` | yes | Marked by an agent, work not yet started. Optional intermediate state. |
| `in_progress` | yes | Active work. |
| `done` | yes | All task acceptance criteria pass, commits landed. |
| `escalated` | yes | **Human attention needed.** Agent hit an unrecoverable issue — verification failed after retries, AC is untestable, or the spec disagrees with reality. Agent stops working the task, keeps owner field, prepends CHECK-IN event with reason. |

**Rename from Rev 1**: the agent-settable human-attention state was named `blocked` in Rev 1, overlapping with the derived dependency state. It is now `escalated`.

### 7.2 Authoritative view rule

- **Task Table rows own the state.** Status + owner + blockedBy + last_update are truth.
- **Session State is informational.** Agents update it but it may lag (e.g., if a session crashed mid-update). When Session State and Task Table disagree, **trust the Task Table**.
- **Progress is computed.** Before any commit that changes a task's status, the committing agent recomputes Progress by counting `done` rows per phase. Progress is never incremented — always set to the counted value. This eliminates drift under concurrent completion.

### 7.3 Timestamp format

ISO-8601 with `Z` suffix, minute resolution: `2026-04-22T17:45Z`. UTC only.

### 7.4 Conflict behavior per section

| Section | How it handles concurrent edits |
|---------|--------------------------------|
| Session State | Each agent edits its own bullet. Different bullets → clean line-wise merge. |
| Progress | Derived, recomputed per commit from counted `done` rows. Immune to concurrent divergence. |
| Task Table | Rows are independent. Conflict only when two agents touch the same row (same claim, or both reaching for P3-LOCK). Later commit loses; loser detects via post-commit verify (§7.5), picks different task. |
| Event Log | Both prepend at the head. ~95% of the time git auto-merges. On conflict: keep both entries, re-sort descending by timestamp. |

### 7.5 Post-commit verify — correct source

After any commit that includes a claim or status flip, the agent **must verify its change landed in the commit by reading `HEAD`, not disk**:

```bash
# Verify from HEAD, not from working tree (working tree may contain the other session's uncommitted writes)
git show HEAD:docs/superpowers/plans/2026-04-22-toolbox-builtin-tools-STATUS.md \
  | grep -E "^\| P0-T1 .* in_progress .* session-a"
```

If the `grep` returns no match, the agent's commit captured a state where its edit was already overwritten (its working-tree write was clobbered by the other session between the write and the commit). **Drop the claim; pick a different task.**

**Why HEAD and not `cat`:** `cat STATUS.md` returns the working-tree file — which may already contain the other session's concurrent edits. `git show HEAD:...` returns exactly what was committed. The distinction catches the write-interleaving race that a disk read cannot see.

### 7.6 Post-commit verify retry budget

If post-commit verify fails 3 consecutive times while trying to claim (or complete) the **same task**, the agent marks itself `idle`, prepends a CHECK-IN event (`"Repeated claim contention on <task-id>; yielding to peer"`), commits, and waits 60s before re-entering the claim loop. This prevents infinite-loop on pathological races.

---

## 8. Design — Agent Workflow

All commits land on `feat/toolbox-redesign` (see §3.2). Sessions never commit to `main`.

### 8.1 Boot (once per session)

```
1. Human tells the agent: "you are session-a" (or session-b). Never guess identity.
2. Verify working branch:
     git branch --show-current   →   must be "feat/toolbox-redesign"
   If not on that branch, STOP and tell the human.
3. Read AGENTS.md in full.
4. Read STATUS.md; skim current state.
5. Edit STATUS.md:
     - Session State line (your bullet): mark self online + timestamp.
     - Event log: prepend "ONLINE · <identity>".
6. Commit via safe-commit (see 8.2 step 6):
     git add docs/superpowers/plans/2026-04-22-toolbox-builtin-tools-STATUS.md
     git commit -m "[coord] session-X online"
7. Enter claim loop (8.2).
```

### 8.2 Claim loop

Note: there is **no `git pull`** in this protocol — there is no remote to pull from in the shared-dir model. All serialization is local via commits and the `.git/index.lock` file.

```
LOOP:
  1. Read STATUS.md from disk (cat the file).
  2. Identify candidate task — the first row matching ALL of:
        status == "pending"
        AND all IDs listed in blockedBy have status == "done" (verify in the same read)
        AND NOT (phase == 3 AND P3-LOCK.status == "in_progress" AND P3-LOCK.owner != me)
  3. If no candidate:
        - If any in_progress task by the other session blocks a task I could work → wait 60s, GOTO 1.
        - If the graph is fully covered (nothing I can do, peer is working) → mark self `idle` in Session State, commit, wait 60s, GOTO 1.
        - If STATUS shows 22/22 done → proceed to end-of-session (8.6).
  4. If candidate is a P3-T*:
        FIRST claim P3-LOCK (set its status → in_progress, owner → session-X, update last_update).
        Then continue to step 5 as normal for the P3-T* row in the same edit.
        The P3-LOCK + P3-T* edits ship in ONE commit so the claim is atomic.
  5. Edit STATUS.md:
        - Task row (and P3-LOCK if step 4 applies): status → in_progress, owner → session-X, last_update → now.
        - Session State (your bullet only): "working on <ID> (claimed HH:MMZ)"
        - Progress: recompute from `done`-count of current Task Table (should not change here since nothing new is `done`).
        - Event log: prepend "CLAIM <ID>" (and "CLAIM P3-LOCK" if applicable).
  6. SAFE-COMMIT (retry-with-backoff on .git/index.lock contention):
        attempt = 0
        while attempt < 5:
          if test -f .git/index.lock:
            sleep 2 + random(0..3)s
            attempt += 1
            continue
          git add docs/superpowers/plans/2026-04-22-toolbox-builtin-tools-STATUS.md
          if that errors with "Unable to create '.git/index.lock'":
            sleep 2 + random(0..3)s
            attempt += 1
            continue
          git commit -m "[coord] session-X claim <ID>"
          if that errors for the same reason: same retry
          break
        If attempt == 5: ESCALATE — stop, report to human, do not proceed.
  7. POST-COMMIT VERIFY (read from HEAD, not disk):
        git show HEAD:docs/superpowers/plans/2026-04-22-toolbox-builtin-tools-STATUS.md \
          | grep -E "^\| <ID> .* in_progress .* session-X"
        If grep matches → proceed to 8.
        If grep misses → your write was overwritten by a concurrent commit:
          - Increment the "consecutive miss" counter for this task.
          - If counter >= 3 on the same task: mark self idle via 8.2 step 3 fall-through,
            prepend CHECK-IN "Repeated claim contention on <ID>; yielding", commit, wait 60s, GOTO 1.
          - Otherwise: silently drop, GOTO 1.
  8. Work the task (see 8.3).
  9. Complete the task (see 8.4).
  10. GOTO 1.
```

### 8.3 Working a task

```
1. Open the phase file for this task (phase-0.md for P0-T1, etc.).
2. Read the task's section: deliverables, AC assertion text (inlined per §9.2), verification commands.
3. Implement. Commit with conventional-commit messages on feat/toolbox-redesign:
      feat(toolbox): add toolDisplay category map and availability helpers
4. Run the task's verification commands from the phase file.
5a. VERIFICATION PASSES → continue to 8.4.
5b. VERIFICATION FAILS:
      Attempt 1: analyze the failure; edit the implementation; re-run verification.
      Attempt 2: if still failing, analyze again; edit; re-run.
      After 2 fix-attempts still failing:
        - Edit STATUS.md: task row status → `escalated`, keep owner, last_update → now.
        - Prepend event: "ESCALATE <ID> · <one-line failure summary>"
        - Safe-commit "[coord] session-X escalate <ID>"
        - Stop working the task. Wait for the human. Do NOT pick up the next task silently —
          the human needs to know something is off.
6. For tasks > 60 min elapsed since claim, emit a CHECK-IN every ~30 min:
      - Bump task's last_update.
      - Prepend event: "CHECK-IN <ID> · <one-line status>"
      - Safe-commit: "[coord] session-X check-in <ID>"
```

### 8.4 Completing a task

```
1. Run the task's verification commands from the phase file. All must pass.
2. For each AC cited in the phase file, confirm the assertion text (inlined) holds. If any AC
   cannot be confirmed but verification commands pass, treat it as a FAIL — go to 8.3 step 5b.
3. Confirm implementation commits are green: typecheck, lint, all affected tests.
4. Edit STATUS.md:
     - Task row: status → `done`, last_update → now.
     - If task was P3-T4 (final P3 task): also set P3-LOCK.status → `done`.
     - Progress: recompute from `done`-count of current Task Table. SET values, never increment.
     - Session State (your bullet): "idle".
     - Event log: prepend "DONE <ID> · <one-line summary>"
5. Safe-commit: "[coord] session-X done <ID>"
6. Post-commit verify (reading HEAD): grep for `"<ID> .* done .* session-X"` in
   `git show HEAD:...STATUS.md`. If missing → your done-write was overwritten, which is a
   protocol violation — report to human and stop.
7. Loop to 8.2.
```

### 8.5 Handling conflicts

In the shared-dir model, there is no "push rejection". The serialization failures you will actually see are:

**8.5.1 `.git/index.lock` contention (pre-commit)** — two sessions ran `git add` simultaneously. Handled by the retry loop in 8.2 step 6. After 5 attempts, escalate to human.

**8.5.2 Post-commit verify miss (concurrent write race)** — your working-tree write was overwritten by the other session between your write and your commit; your commit captured their state, not yours. Handled by 8.2 step 7 (drop claim, pick different task, 3-strikes cap).

**8.5.3 Manual rebase is NOT in this protocol.** There are no merge conflicts to resolve interactively. All conflicts are handled by the "drop and retry" path. If you find yourself in a state that requires `git rebase -i` or manual conflict markers, stop and tell the human — something has gone wrong beyond what this protocol models.

**8.5.4 P3-LOCK collision**: if your P3 claim commit succeeds but post-commit verify shows P3-LOCK now owned by the other session (your P3-LOCK write was clobbered before your commit captured it), drop the P3 claim and pick a non-P3 task. The session that landed the first P3-LOCK commit owns all of P3.

### 8.6 End of session

```
When told to stop, or when STATUS shows 22/22 done (P3-LOCK also `done`):
  - Edit STATUS.md: your Session State bullet → "offline"
  - Event log: prepend "OFFLINE · <reason>"
  - Safe-commit: "[coord] session-X offline"
```

### 8.7 Commit message conventions

| Commit type | Format | Touches |
|-------------|--------|---------|
| Coordination | `[coord] session-X <verb> <TASK-ID>` | STATUS.md only |
| Implementation | `feat(toolbox): ...`, `fix(toolbox): ...`, `test(toolbox): ...`, `refactor(toolbox): ...` | Everything else |

`[coord]` prefix enables filtering: `git log --oneline --grep='^\[coord\]'` for coordination history; `git log --oneline --invert-grep --grep='^\[coord\]'` for implementation work.

Coordination commits touch **only** `docs/superpowers/plans/2026-04-22-toolbox-builtin-tools-STATUS.md`. Never stage implementation files in a coord commit; never stage STATUS.md in an implementation commit.

---

## 9. Design — File Templates

### 9.1 AGENTS.md template (fully expanded, ~150 lines)

writing-plans MUST copy this verbatim into `docs/superpowers/plans/2026-04-22-toolbox-builtin-tools-AGENTS.md`. No summarization.

```markdown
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
```

### 9.2 Phase file template

Phase files use **blockedBy as the authoritative gate**, not phase-level entry criteria. A task is workable the moment its blockedBy entries are `done`, regardless of whether its "phase" as a whole has completed.

Each task's acceptance criteria inline the **full assertion text** from the feature spec — agents working off this phase file should NOT need to open the feature spec to know what an AC asserts.

```markdown
# Phase N — <Title>

**Spec reference:** `claudedocs/design_toolbox_builtin_tools_redesign_20260422.md` §6 Phase N
**Exit criteria:** all P{N}-T* are `done`; every inlined AC below confirmed.
**Estimated effort:** X–Y hours (from feature spec §6).
**Commit strategy:** one conventional-commit PR per task (Phases 0, 1, 2, 4); one shared-branch series for Phase 3 with feature PR opened at end of P4-T2.

## Task Definitions

### P{N}-T1 — <Short title>

**Deliverables (file-level, concrete):**
- CREATE `<absolute path>` per feature spec §<section>
  - Exports: `<symbols>`
- EDIT `<absolute path>` to `<specific change>`

**Acceptance criteria (inlined from feature spec §7):**
- **AC-B1**: Every tool name in the union of arrays in `server/data/tool-definitions.json`
            appears in exactly one `TOOL_CATEGORY_MAP` entry. Validation: iterate JSON keys,
            assert membership in `server/src/__tests__/config/toolDisplay.test.ts`.
- **AC-B14**: `ALL_TOOL_DEFINITIONS.length` equals the JSON-derived count
             (today: 42, computed by `jq '[.[] | if type == "array" then .[] else empty end] | length'`).
             Assertion uses JSON-derived number, not a hardcoded literal.

**Verification commands:**
\`\`\`bash
cd server && bun run typecheck
cd server && bun test src/__tests__/config/toolDisplay.test.ts
\`\`\`

**blockedBy:** —
**Blocks:** P0-T3, all of P1

**Notes / gotchas (from Rev-3 spec review):**
- Use `.filter(Boolean)` guard for `DEVIANTART_TOOLS` / `YOUTUBE_TOOLS` (they are `undefined` at runtime).
- Do not hardcode "42" in the test — compute from the JSON so drift is surfaced, not hidden.
- `computeAvailability` imports `ALWAYS_ON_TOOL_NAMES` and `DISCOVERABLE_TOOL_NAMES`
  from `../services/tools/toolRouter.js` (verified exported at toolRouter.ts:31, 35).

---

### P{N}-T2 — <Next title>

(same shape — always include inlined AC text, not just IDs)
```

**Why inlined AC text**: an agent with stale context (e.g., resumed after a break) may not have the feature spec in its active working memory. Phase files serve as the agent's local contract; requiring them to cross-reference spec §7 for every AC adds a failure mode that inlining avoids. The redundancy is cheap (a few hundred words per phase file); the robustness is worth it.

---

## 10. Initialization Procedure

When the human is ready to start:

```
1. Human runs: /superpowers:writing-plans (this design spec as input).
2. writing-plans generates all 7 files:
     - STATUS.md with 22 tasks + P3-LOCK sentinel row, all status=pending, no owners.
     - AGENTS.md copied VERBATIM from template §9.1 (no summarization).
     - phase-0.md through phase-4.md from template §9.2,
       filled from the decomposition in §5, with FULL inlined AC text from feature spec §7.
3. Human inspects files. Specifically verifies:
     - AGENTS.md matches §9.1 character-for-character.
     - Every AC cited in phase files has its full assertion text inlined, not just the ID.
     - STATUS.md includes the P3-LOCK row.
4. Human creates the feature branch and commits the scaffold:
     git checkout -b feat/toolbox-redesign
     git add docs/superpowers/plans/2026-04-22-toolbox-builtin-tools-*.md
     git commit -m "docs(toolbox): roadmap coordination scaffold for built-in tools redesign"
5. Human opens 2 opencode sessions in ~/bonobo-terminal. Both sessions are on the
   feat/toolbox-redesign branch (the shared working directory carries the branch state).
6. In session 1: "you are session-a, read AGENTS.md and begin"
   In session 2: "you are session-b, read AGENTS.md and begin"
7. Both sessions execute §8.1 boot, then enter §8.2 loop.
8. Human observes STATUS.md + event log periodically:
     - git log --oneline --grep='^\[coord\]' | head -20   (recent coordination)
     - git log --oneline --invert-grep --grep='^\[coord\]' | head -20   (recent implementation)
     - grep -c '\bdone\b' docs/superpowers/plans/*-STATUS.md   (quick progress check)
9. When STATUS shows 22/22 done AND P3-LOCK done:
     - Both sessions will mark themselves offline and stop (per §8.6).
     - Human runs the top-level gate (feature spec AC-B11):
         cd server && bun test      (all backend tests)
         cd src && bun run typecheck
         cd src && bun run lint:css
         bun run test:e2e           (Playwright)
     - All green → human opens PR from feat/toolbox-redesign → main.
     - Any red → human investigates, adds a recovery task to STATUS.md,
       resumes one session to work it.
```

---

## 11. Done Criteria & Handoff

**The coordination is done when:**
- STATUS.md shows `Total: 22/22 done`.
- Both Session State entries are `offline`.
- All implementation commits are on `main`.
- Feature PR (if separate-branch workflow used) passes review.

**After done:**
- STATUS.md + phase files + AGENTS.md stay in `docs/superpowers/plans/` as historical record.
- Event log becomes the audit trail — don't delete.
- The feature spec at `claudedocs/design_toolbox_builtin_tools_redesign_20260422.md` stays as the canonical "why" reference.

---

## 12. Risks & Mitigations

### Resolved in Rev 2

- **Git vocabulary wrong for shared-dir.** Rev 1 used `git pull --rebase` etc. which don't apply without a remote. Rev 2 uses `.git/index.lock` retry-with-backoff (§8.2 step 6) and no pulls.
- **Post-commit verify read the wrong source.** Rev 1 said "re-read STATUS.md" (disk); Rev 2 uses `git show HEAD:...STATUS.md` (§7.5) to avoid picking up uncommitted foreign writes.
- **Branch strategy ambiguous.** Rev 1 said "main" in one place and "feature PR" in another. Rev 2 declares `feat/toolbox-redesign` in §3.2.
- **P3 lock race.** Rev 1's pre-claim check could false-clear between read and commit. Rev 2 introduces P3-LOCK sentinel row (§5, §8.2 step 4) that forces merge conflict on any simultaneous P3 double-claim.
- **`blocked` dual meaning.** Rev 1 used `blocked` for both "dependency not done" and "needs human". Rev 2 uses `blocked` (derived) and `escalated` (agent-written).
- **Progress drift.** Rev 1 had agents increment Progress; concurrent writes silently lose. Rev 2 treats Progress as derived (recompute per commit from `done`-count).
- **No verification-fail branch.** Rev 1 said "run verification commands" with no failure path. Rev 2 has §8.3 step 5b (2 retries, then `escalated`).
- **AC-B11 orphan.** Rev 1 never tied AC-B11 (top-level `bun test` gate) to any task. Rev 2 ties it to the §10 step 9 human-gate procedure at rollout end.
- **AGENTS.md placeholders.** Rev 1 had `[condensed from §8]` placeholders. Rev 2 expands §9.1 verbatim.
- **Phase entry criteria contradicted blockedBy.** Rev 1's template §9.2 had both. Rev 2 removes entry criteria — blockedBy is authoritative.
- **Session State vs Task Table ambiguity.** Rev 2 §7.2 declares Task Table authoritative.

### Residual Risks

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|-----------|
| One session crashes mid-task, leaves stale `in_progress` row | Medium | Medium | Human sees stale `last_update` (>60 min), manually resets row to `pending`. Agents that encounter stale Session State fall back to Task Table per §7.2. Acceptable for human-supervised rollout. |
| `.git/index.lock` retry exhausts 5 attempts | Low | High | §8.2 step 6 escalates to human. Signals systemic issue (filesystem, runaway process) rather than normal contention. |
| Both agents pick different P3 tasks in the race window between STATUS read and P3-LOCK commit | Low | High | P3-LOCK sentinel (§5 + §8.2 step 4) forces them to collide on the same row → post-commit verify catches it → loser drops. |
| Post-commit verify-miss infinite loop | Very low | Medium | §7.6 3-strikes cap: after 3 misses on the same task, agent yields (idle, wait 60s). |
| Verification commands pass but AC assertion is subtly unmet (false-done) | Low | Medium | §8.4 step 2 requires agent to confirm each inlined AC assertion text, not just run commands. Final human gate at §10 step 9 (full test suite) is the last backstop. |
| Agents disagree on task scope despite inlined AC text | Low | Low | Inlined AC text + verification commands + notes/gotchas should cover 95%. Remaining 5% → agent escalates, human arbitrates. |
| Scope change mid-roadmap | Medium | Low | Human pauses both sessions, edits phase file + adds tasks to STATUS, resumes. |
| Event log grows unboundedly | High over time | Low | Accepted. 22 tasks × ~3 events avg + check-ins = ~100 entries. Can archive post-completion. |
| Coord commits clutter git log | High | Low | `--invert-grep --grep='^\[coord\]'` shows only implementation work. |
| Human forgets to tell a session its identity | Low | Medium | First rule in AGENTS.md: refuse to proceed without explicit identity. |
| Human forgets to check out `feat/toolbox-redesign` before spawning sessions | Low | High | §8.1 step 2: agent verifies branch at boot; refuses if mismatch. |
| No human review of self-certified `done` before PR | Medium | Low | §10 step 9 runs full test suite as the human gate before PR open. Additionally, P3 (security-relevant router filter) can be flagged for closer review at PR time. |

---

## 13. Open Questions (none blocking)

- **Heartbeat threshold for detecting stale claims?** Not modeled; human judges based on `last_update` column. If stale-session becomes a real problem, add a 30-min heartbeat + stale-steal rule in a future revision.
- **What if a task needs to be split mid-work?** Agent pauses, marks `blocked` with a CHECK-IN explaining why, human edits phase file to split, agent resumes. Out-of-band workflow; not expected often.

---

## 14. BDD Scenarios (race-window & edge-case coverage)

Algorithmic prose in §7–§8 covers the normal path. These Given/When/Then scenarios expose race windows and edge cases that the algorithms make implicit.

### Scenario 1 — Happy path, two sessions working independent P2 components

```
Given session-a is idle after finishing P0, P1
  And session-b is idle after finishing one P1 task
  And P2-T1, P2-T2, P2-T3 are all pending with blockedBy == [P1-T3] (which is done)
When session-a reads STATUS.md and claims P2-T1 (commit lands at T0)
 And session-b reads STATUS.md 200ms later and claims P2-T2 (commit lands at T0+300ms)
Then both post-commit verifies pass (different rows, no conflict)
 And both sessions work in parallel
 And the event log shows two CLAIM entries at T0 and T0+300ms
```

### Scenario 2 — Index-lock contention during P2 burst

```
Given session-a and session-b both finish their current task within 50ms of each other
  And both try to claim P2-T4 (rewrite BuiltinToolsSection.tsx)
When session-a's `git add STATUS.md` acquires .git/index.lock at T0
 And session-b's `git add STATUS.md` at T0+5ms fails ("Unable to create '.git/index.lock'")
Then session-b's safe-commit retry loop (§8.2 step 6) sleeps 2–5s with jitter
 And by the time session-b retries, session-a has committed
 And session-b's re-read of STATUS.md shows P2-T4 in_progress by session-a
 And session-b proceeds to find a different pending task (P2-T6 or P2-T7)
```

### Scenario 3 — P3-LOCK collision

```
Given P2 is fully done and P3-LOCK is pending
  And session-a reads STATUS at T0 and prepares a P3-T1 claim (also touching P3-LOCK)
  And session-b reads STATUS at T0+100ms and prepares a P3-T2 claim (also touching P3-LOCK)
When session-a's commit lands at T0+400ms with P3-LOCK.owner = session-a
 And session-b's commit attempt at T0+500ms also sets P3-LOCK.owner = session-b
Then session-b's commit captures the working-tree STATUS.md which contains its P3-LOCK write
      overlaid on top of session-a's (whichever wrote last to disk wins the line)
 And session-b's post-commit verify runs `git show HEAD:...STATUS.md | grep "P3-LOCK.*in_progress.*session-b"`
 And if session-b's write won the line: verify passes, but session-a's commit is earlier in history →
     session-a's CLAIM event is above session-b's in the log → human resolves by reverting session-b
     (edge case; extremely rare; covered by §8.5.4 residual safeguard)
 And if session-a's write won the line: session-b's verify fails → session-b drops P3 claim → picks non-P3 task
```

### Scenario 4 — Verification fails after 2 fix attempts (escalation path)

```
Given session-a has claimed P1-T5 (write toolboxTools.test.ts)
  And session-a's implementation commit has landed
When session-a runs `cd server && bun test src/__tests__/routes/toolboxTools.test.ts`
 And the test fails with "expected tools.length to equal 42, got 41" (DEVIANTART_TOOLS undefined-guard bug)
Then session-a reads the failure, identifies the cause, applies a fix, commits, re-runs (attempt 1)
 And if still failing: one more fix + re-run (attempt 2)
 And if STILL failing after attempt 2:
   session-a edits STATUS.md → P1-T5 status = "escalated", last_update = now
   Event log: "ESCALATE P1-T5 · 42 vs 41 tool-count mismatch; can't reconcile with spec"
   Safe-commit "[coord] session-a escalate P1-T5"
   session-a stops, does NOT pick another task, waits for human
```

### Scenario 5 — One session crashes mid-P2

```
Given session-b is in_progress on P2-T3 (ToolSchemaModal.tsx)
  And the opencode process for session-b terminates unexpectedly
When session-a completes its current task
 And session-a reads STATUS.md and sees P2-T3 in_progress by session-b with last_update = 45 min ago
Then session-a does NOT silently steal the task (no stale-steal in Rev 2)
 And session-a works other pending tasks (e.g., P2-T5) if any
 And if no unblocked non-session-b tasks remain: session-a marks self idle, waits
 And after 60 min (human-observable stale window), human intervenes:
   - Human edits STATUS.md manually: P2-T3 status = "pending", owner = —.
   - Commits: `[coord] human manual-reset P2-T3 after session-b crash`.
   - Human restarts session-b (or session-a picks up P2-T3 on its next loop).
```

---

## Appendix A — Why this shape

**Why a task-claim backlog over a phase pipeline:** Phase 2's 4 independent components are the biggest parallelism opportunity. A rigid pipeline would gate them behind artificial handoff boundaries.

**Why git-commit-based claim over file-locks:** git already exists, conflicts are loud, and commits double as the audit log. A file-lock convention adds a primitive that can go stale (lock files not cleaned up on crash).

**Why STATUS.md is a single file, not split:** 2 sessions rarely conflict on the same row or adjacent event-log entries. Splitting would add indirection (merged reads from multiple files) for marginal gain.

**Why per-phase plan files over one big plan file:** keeps each file short enough to navigate fast (~100–200 lines), matches existing repo convention (`2026-04-17-*.md`-style plans per scoped unit), isolates changes when scope in one phase is edited.

**Why `[coord]` commit prefix:** trivially filterable. `git log --oneline --invert-grep --grep='^\[coord\]'` shows only real implementation work. `--grep='^\[coord\]'` shows only coordination activity.

---

**Next step:** invoke writing-plans to generate the 7 coordination files from this spec.
