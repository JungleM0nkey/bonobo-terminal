# Toolbox Redesign — Roadmap Coordination Design

**Date:** 2026-04-22
**Status:** Design approved, ready for writing-plans
**Feature spec under coordination:** `claudedocs/design_toolbox_builtin_tools_redesign_20260422.md` (Revision 3)
**Coordination target:** two parallel opencode sessions sharing the `~/bonobo-terminal` working directory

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

**Constraint:** any session with a P3-T* task `in_progress` locks all remaining P3 tasks until done. The other session must skip Phase 3 work. This enforces the spec's single-PR atomicity.

**Operational PR detail:** the owning session works P3-T1 → P3-T2 → P3-T3 → P3-T4 serially (same branch), checks in after each task individually, and opens the feature PR only after P3-T4 is `done`. The 4 tasks share one PR; STATUS.md tracks them separately so progress stays visible.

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

**Total:** 22 tasks, ~28 hours single-session equivalent, ~14–17 hours with 2 sessions.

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

Single file, four sections.

```markdown
# Toolbox Built-in Tools Redesign — STATUS

**Spec:** `claudedocs/design_toolbox_builtin_tools_redesign_20260422.md` (Revision 3)
**Started:** 2026-04-22
**Total tasks:** 22  (P0: 3 · P1: 6 · P2: 7 · P3: 4 · P4: 2)

---

## 1. Session State

- **Session A** — idle · last check-in 2026-04-22T17:45Z
- **Session B** — working on **P0-T2** (claimed 17:40Z, last update 17:42Z)

## 2. Progress

- P0: 1/3 · P1: 0/6 · P2: 0/7 · P3: 0/4 · P4: 0/2
- **Total: 1/22 done**

## 3. Task Table

| ID     | Phase | Title                                           | Status      | Owner      | Blocked By      | Last Update       |
|--------|-------|-------------------------------------------------|-------------|------------|-----------------|-------------------|
| P0-T1  | 0     | toolDisplay.ts                                  | done        | session-a  | —               | 2026-04-22T17:45Z |
| P0-T2  | 0     | ALL_TOOL_DEFINITIONS aggregate                  | in_progress | session-b  | —               | 2026-04-22T17:42Z |
| P0-T3  | 0     | toolDisplay.test.ts                             | pending     | —          | P0-T1, P0-T2    | —                 |
| ...    |       |                                                 |             |            |                 |                   |

## 4. Event Log (append-only, newest first)

- 2026-04-22T17:45Z · session-a · DONE P0-T1 · "All 3 AC cases green."
- 2026-04-22T17:42Z · session-b · CHECK-IN P0-T2 · "Aggregate built; writing test next."
- 2026-04-22T17:40Z · session-b · CLAIM P0-T2
- 2026-04-22T17:30Z · session-a · CLAIM P0-T1
```

### 7.1 Status vocabulary

Exactly five values:

| Status | Meaning |
|--------|---------|
| `pending` | Unclaimed and all `blockedBy` entries are `done`. Open for grab. |
| `blocked` | Derived: at least one entry in `blockedBy` is not yet `done`. Agents skip. |
| `claimed` | Marked by an agent, work not yet started. Optional intermediate state. |
| `in_progress` | Active work. |
| `done` | All task acceptance criteria pass, commits landed. |

### 7.2 Timestamp format

ISO-8601 with `Z` suffix, minute resolution: `2026-04-22T17:45Z`. No timezones other than UTC.

### 7.3 Conflict behavior per section

| Section | How it handles concurrent edits |
|---------|--------------------------------|
| Session State | Each agent edits its own bullet. Different bullets → clean line-wise merge. |
| Progress | Recomputed from the table. Rarely conflicts. |
| Task Table | Rows are independent. Conflict only when two agents touch the same row (same claim). Later commit loses; loser detects on post-commit verify, picks different task. |
| Event Log | Both prepend at the head. ~95% of the time git auto-merges. On conflict: keep both entries, re-sort descending by timestamp. |

### 7.4 Claim race protection

After any commit that includes a claim or status flip, the agent **must re-read STATUS.md and verify its change is still present**. If the other agent's commit overwrote it (requires simultaneous edits inside the commit window — small but possible), the agent drops the claim and picks a different task.

---

## 8. Design — Agent Workflow

### 8.1 Boot (once per session)

```
1. Human tells agent: "you are session-a" (or session-b).
2. Read AGENTS.md in full.
3. Read STATUS.md, skim current state.
4. Update Session State line (mark self online + timestamp).
5. Prepend event: "ONLINE · <reason>".
6. git add STATUS.md && git commit -m "[coord] session-X online"
7. Enter claim loop.
```

### 8.2 Claim loop

```
LOOP:
  1. git pull --ff-only       (no-op in shared dir; kept for discipline)
  2. Read STATUS.md.
  3. Candidate = first task where:
        status == "pending"
        AND all entries in blockedBy are "done"
        AND NOT (phase == 3 AND other session has any P3-T* in_progress)
  4. If no candidate:
        - Other session has a blocker I need? Wait 60s, re-read.
        - Fully blocked, no work? Mark self idle, commit, exit cleanly.
  5. Edit STATUS.md:
        - Task row: status → in_progress, owner → session-X, last_update → now.
        - Session State: "working on <ID> (claimed HH:MMZ)"
        - Event log: prepend "CLAIM <ID>"
  6. git add STATUS.md && git commit -m "[coord] session-X claim <ID>"
  7. POST-COMMIT VERIFY:
        Re-read STATUS.md.
        If row still shows session-X in_progress → proceed.
        Else → drop claim (silently), GOTO 1.
  8. Work the task (see 8.3).
  9. Complete the task (see 8.4).
  10. GOTO 1.
```

### 8.3 Working a task

```
1. Open the phase file for this task (phase-0.md for P0-T1, etc.).
2. Read the task's section: deliverables, AC refs, verification commands.
3. Read referenced spec sections (claudedocs/…20260422.md) as needed.
4. Implement. Commit with conventional-commit messages:
      feat(toolbox): add toolDisplay category map and availability helpers
5. Run the task's verification commands (listed in the phase file).
6. For tasks > 60 min, emit a CHECK-IN every ~30 min:
      - Bump task's last_update.
      - Prepend event: "CHECK-IN <ID> · <one-line status>"
      - Commit: "[coord] session-X check-in <ID>"
```

### 8.4 Completing a task

```
1. Verify ALL acceptance criteria in the task's block pass.
2. Confirm implementation commits are green (typecheck, lint, tests).
3. Edit STATUS.md:
     - Task row: status → done, last_update → now.
     - Progress section: bump P{phase} counter and Total.
     - Session State: "idle".
     - Event log: prepend "DONE <ID> · <one-line summary>"
4. Commit: "[coord] session-X done <ID>"
5. POST-COMMIT VERIFY.
6. Loop to 8.2.
```

### 8.5 Handling conflicts

**On `git commit` rejection** (foreign commit landed first — rare in shared dir but possible):
```
git pull --rebase
If STATUS.md has merge conflicts:
  - Session State: keep both lines, re-sort.
  - Task Table: if both tried same task, THE OTHER SESSION WINS.
               Drop your claim, adopt their row, pick different task.
  - Event Log: keep both entries, re-sort descending by timestamp.
git add STATUS.md && git rebase --continue
Retry commit.
```

**On post-commit verify failure** (your claim was overwritten): the other session is working the task. Re-enter claim loop, pick different task.

**On P3 collision** (both accidentally claim any P3-T*): the session that claimed later drops. Only one session works all of P3.

### 8.6 End of session

```
When told to stop, or when STATUS shows 22/22 done:
  - Session State: mark self offline.
  - Event log: prepend "OFFLINE · <reason>"
  - Commit: "[coord] session-X offline"
```

### 8.7 Commit message conventions

| Commit type | Format | Touches |
|-------------|--------|---------|
| Coordination | `[coord] session-X <verb> <TASK-ID>` | STATUS.md only |
| Implementation | `feat(toolbox): ...`, `fix(toolbox): ...`, `test(toolbox): ...`, etc. | Everything else |

`[coord]` prefix enables filtering: `git log --oneline --grep='^\[coord\]'`.

---

## 9. Design — File Templates

### 9.1 AGENTS.md template (~80 lines)

```markdown
# Agent Protocol — Toolbox Built-in Tools Redesign

Read this file once at session start, then drive off STATUS.md and the phase files.

## Identity
At session start, the human tells you "you are session-a" or "you are session-b".
Use that identity in all STATUS.md writes and commit messages. Never guess.

## Files
- Spec (read-only): claudedocs/design_toolbox_builtin_tools_redesign_20260422.md
- This file (read-once): docs/superpowers/plans/2026-04-22-toolbox-builtin-tools-AGENTS.md
- Coordination (read-write, hot): docs/superpowers/plans/2026-04-22-toolbox-builtin-tools-STATUS.md
- Phase plans (read-mostly): docs/superpowers/plans/2026-04-22-toolbox-builtin-tools-phase-{0..4}.md

## The loop
[condensed from §8]

## Commit conventions
[as §8.7]

## Conflict handling
[as §8.5]

## Rules of engagement
- Never work a task not in STATUS.md. Stop and tell the human if something's missing.
- Never skip acceptance criteria. If one can't pass, mark `blocked`, CHECK-IN explaining why, stop.
- Phase 3 is single-session. If the other session has any P3-T* in_progress, don't touch P3.
- Don't amend the other session's commits.
- Don't edit phase files unless scope has changed and the human approves.
- When STATUS shows 22/22 done, mark self offline, stop.

## When to escalate
- Spec contradicts reality (code-reality gap the spec missed).
- An acceptance criterion fundamentally cannot pass.
- Both sessions stuck or looping.
- Anything unexpected (new TS errors, service down, etc.).
```

### 9.2 Phase file template

```markdown
# Phase N — <Title>

**Spec reference:** §6 "Phase N" of design doc
**Entry criteria:** all tasks in phases 0..N-1 are `done`
**Exit criteria:** all P{N}-T* are `done`; acceptance criteria pass
**Estimated effort:** X–Y hours
**PR strategy:** <per-task | atomic-single-PR for P3 | etc.>

## Task Definitions

### P{N}-T1 — <Short title>

**Deliverables** (file-level, concrete):
- CREATE `<path>` per spec §<section>
  - Exports: <symbols>
- EDIT `<path>` to <specific change>

**Acceptance criteria** (cite IDs from spec §7):
- AC-B1 — ...
- AC-B14 — ...

**Verification commands:**
\`\`\`bash
cd server && bun run typecheck
cd server && bun test src/__tests__/config/toolDisplay.test.ts
\`\`\`

**Depends on (blockedBy):** —
**Blocks:** P0-T3, all of P1

**Notes / gotchas** (from spec review):
- <specific pitfalls, one per line>

---

### P{N}-T2 — <Next title>
(same shape)
```

---

## 10. Initialization Procedure

When the human is ready to start:

```
1. Human runs: /superpowers:writing-plans (this design spec as input).
2. writing-plans generates all 7 files:
     - STATUS.md with all 22 tasks pending, no owners
     - AGENTS.md from template §9.1
     - phase-0.md through phase-4.md from template §9.2,
       filled from the decomposition in §5
3. Human inspects files, adjusts if needed.
4. Human commits in one go:
     docs(toolbox): roadmap coordination scaffold for built-in tools redesign
5. Human opens 2 opencode sessions in the same working directory.
6. In session 1: "you are session-a, read AGENTS.md and begin"
   In session 2: "you are session-b, read AGENTS.md and begin"
7. Both sessions enter the loop in §8.2.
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

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|-----------|
| Both sessions claim the same task simultaneously | Low | Low | Post-commit verify step (§7.4) catches it; loser picks different task. |
| One session crashes mid-task, leaves stale `in_progress` row | Medium | Medium | No automated recovery. Human sees stale `last_update` (>60 min), manually resets row to `pending`. Acceptable for a human-supervised rollout. |
| Agents disagree on what "done" means for a task | Medium | Medium | Each task's acceptance criteria are specific AC-B*/AC-F* IDs from spec §7, with exact verification commands. Ambiguity resolved by referring to the spec. |
| Scope change mid-roadmap requires editing phase files | Medium | Low | AGENTS.md rule: don't edit phase files without human approval. Human pauses both sessions, edits, resumes. |
| Phase 3 single-PR constraint violated (both sessions grab P3 tasks) | Low | High | §8.2 step 3 explicit check: "AND NOT (phase == 3 AND other session has P3-T* in_progress)". Belt-and-suspenders: §8.5 P3-collision rule. |
| Event log gets unwieldy after many check-ins | High over time | Low | Acceptable. Event log is append-only history; can be trimmed or archived post-completion. |
| Git commits become noisy with `[coord]` entries | High | Low | Accepted tradeoff. `git log --oneline --grep='^\[coord\]'` cleanly filters. |
| Human forgets to tell one session its identity | Low | Medium | First rule in AGENTS.md: "the human tells you … never guess." Agent must refuse to proceed without identity. |

---

## 13. Open Questions (none blocking)

- **Heartbeat threshold for detecting stale claims?** Not modeled; human judges based on `last_update` column. If stale-session becomes a real problem, add a 30-min heartbeat + stale-steal rule in a future revision.
- **What if a task needs to be split mid-work?** Agent pauses, marks `blocked` with a CHECK-IN explaining why, human edits phase file to split, agent resumes. Out-of-band workflow; not expected often.

---

## Appendix A — Why this shape

**Why a task-claim backlog over a phase pipeline:** Phase 2's 4 independent components are the biggest parallelism opportunity. A rigid pipeline would gate them behind artificial handoff boundaries.

**Why git-commit-based claim over file-locks:** git already exists, conflicts are loud, and commits double as the audit log. A file-lock convention adds a primitive that can go stale (lock files not cleaned up on crash).

**Why STATUS.md is a single file, not split:** 2 sessions rarely conflict on the same row or adjacent event-log entries. Splitting would add indirection (merged reads from multiple files) for marginal gain.

**Why per-phase plan files over one big plan file:** keeps each file short enough to navigate fast (~100–200 lines), matches existing repo convention (`2026-04-17-*.md`-style plans per scoped unit), isolates changes when scope in one phase is edited.

**Why `[coord]` commit prefix:** trivially filterable. `git log --oneline --invert-grep --grep='^\[coord\]'` shows only real implementation work. `--grep='^\[coord\]'` shows only coordination activity.

---

**Next step:** invoke writing-plans to generate the 7 coordination files from this spec.
