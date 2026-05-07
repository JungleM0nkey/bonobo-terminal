# Toolbox Built-in Tools Redesign — STATUS

**Feature spec:** `claudedocs/design_toolbox_builtin_tools_redesign_20260422.md` (Revision 3)
**Coordination spec:** `docs/superpowers/specs/2026-04-22-toolbox-redesign-roadmap-coordination-design.md` (Revision 2)
**Branch:** `feat/toolbox-redesign`
**Started:** — (bump when first session boots)
**Total tasks:** 22  (P0: 3 · P1: 6 · P2: 7 · P3: 4 · P4: 2)  +  P3-LOCK sentinel

---

## 1. Session State (informational — Task Table is authoritative)

- **Session A** — ONLINE — ROLLOUT COMPLETE 22/22 + P3-LOCK done (20:05Z)
- **Session B** — offline

## 2. Progress (derived; recomputed on write by counting `done` rows in the Task Table)

- P0: 3/3 · P1: 6/6 · P2: 7/7 · P3: 4/4 · P4: 2/2
- **Total: 22/22 done**

## 3. Task Table (authoritative state)

| ID       | Phase | Title                                                                    | Status  | Owner | Blocked By            | Last Update |
|----------|-------|--------------------------------------------------------------------------|---------|-------|-----------------------|-------------|
| P0-T1    | 0     | Create server/src/config/toolDisplay.ts                                  | done | session-a | —                     | 18:24Z     |
| P0-T2    | 0     | Add ALL_TOOL_DEFINITIONS aggregate to toolDefs/index.ts                  | done | session-a | —                     | 18:29Z     |
| P0-T3    | 0     | Write toolDisplay.test.ts (AC-B1, AC-B14, availability derivation)       | done | session-a | P0-T1, P0-T2     | 18:34Z     |
| P1-T1    | 1     | Create server/src/config/builtinToolState.ts (cache + reset hook)        | done | session-a | P0-T3           | 18:39Z     |
| P1-T2    | 1     | Create server/src/types/toolDisplay.ts (EnrichedTool, response types)    | done | session-a | P0-T3           | 18:44Z     |
| P1-T3    | 1     | Add GET /api/toolbox/tools handler to toolbox.ts                         | done | session-a | P1-T1, P1-T2     | 18:49Z     |
| P1-T4    | 1     | Write builtinToolState.test.ts (AC-B9 corrupt-JSON recovery)             | done | session-a | P1-T1           | 18:54Z     |
| P1-T5    | 1     | Write toolboxTools.test.ts (AC-B2..B5, B10, B13)                         | done | session-a | P1-T3           | 19:01Z     |
| P1-T6    | 1     | Deprecation comment on /system/tool-groups + update CLAUDE.md API table  | done | session-a | P0-T3           | 19:06Z     |
| P2-T1    | 2     | ToolRow.tsx + CSS (pure display, inert toggle)                           | done | session-a | P1-T3           | 19:13Z     |
| P2-T2    | 2     | ToolCategoryCard.tsx + CSS (collapsible wrapper)                         | done | session-a | P1-T3           | 19:18Z     |
| P2-T3    | 2     | ToolSchemaModal.tsx + CSS (eager CodeMirror, reactive lookup)            | done | session-a | P1-T3           | 19:23Z     |
| P2-T4    | 2     | Rewrite BuiltinToolsSection.tsx + CSS (fetch, filter, state machine)     | done | session-a | P2-T1, P2-T2     | 19:28Z     |
| P2-T5    | 2     | SettingsDrawer.tsx — add refreshKey state + prop threading               | done | session-a | P2-T4           | 19:35Z     |
| P2-T6    | 2     | Playwright e2e suite (AC-F1..F8, F8b, F11..F13, F15)                     | done | session-a | P2-T3, P2-T4     | 19:39Z     |
| P2-T7    | 2     | Delete old GroupCard inline code; audit CSS lint baseline                | done | session-a | P2-T4                 | 19:42Z     |
| P3-LOCK  | 3     | **SENTINEL — must be owned to work any P3-T***                           | done | session-a | P2-T6, P2-T7          | 20:02Z     |
| P3-T1    | 3     | Router filter + PUT orphan-stripping + reloadDisabledTools()             | done | session-a | P2-T6, P2-T7          | 19:50Z     |
| P3-T2    | 3     | Backend tests toolRouterDisabled + toolboxPutValidation                  | done | session-a | P3-T1                 | 19:55Z     |
| P3-T3    | 3     | Activate ToolRow toggle + optimistic PUT + refetch-on-focus              | done | session-a | P3-T1                 | 19:55Z     |
| P3-T4    | 3     | SettingsDrawer.profileError + Playwright AC-F9, F10, F14, F16, F17       | done | session-a | P3-T3                 | 20:02Z     |
| P4-T1    | 4     | Inline token cost span on ToolRow + CSS                                  | done | session-a | P3-T4                 | 20:05Z     |
| P4-T2    | 4     | Token cost badge in ToolSchemaModal metadata row                         | done | session-a | P3-T4                 | 20:05Z     |

## 4. Event Log (append-only, newest first)

- **CLAIM P4-T1** session-a (20:03Z)
- **DISPATCH-IMPL P4-T1** session-a (20:03Z)
- **REVIEW-PASS P4-T1 spec** session-a (20:05Z)
- **REVIEW-PASS P4-T1 quality** session-a (20:05Z)
- **DONE P4-T1** session-a (20:05Z) · reviewers: spec ✓ quality ✓
- **CLAIM P4-T2** session-a (20:03Z)
- **DISPATCH-IMPL P4-T2** session-a (20:03Z)
- **REVIEW-PASS P4-T2 spec** session-a (20:05Z)
- **REVIEW-PASS P4-T2 quality** session-a (20:05Z)
- **DONE P4-T2** session-a (20:05Z) · reviewers: spec ✓ quality ✓
- **CLAIM P3-T4** session-a (19:57Z)
- **DISPATCH-IMPL P3-T4** session-a (19:57Z)
- **REVIEW-PASS P3-T4 spec** session-a (20:01Z)
- **REVIEW-PASS P3-T4 quality** session-a (20:01Z)
- **DONE P3-T4** session-a (20:02Z) · reviewers: spec ✓ quality ✓
- **DONE P3-LOCK** session-a (20:02Z)
- **CLAIM P3-T2** session-a (19:51Z)
- **DISPATCH-IMPL P3-T2** session-a (19:51Z)
- **REVIEW-PASS P3-T2 spec** session-a (19:55Z)
- **REVIEW-PASS P3-T2 quality** session-a (19:55Z)
- **DONE P3-T2** session-a (19:55Z) · reviewers: spec ✓ quality ✓
- **CLAIM P3-T3** session-a (19:51Z)
- **DISPATCH-IMPL P3-T3** session-a (19:51Z)
- **REVIEW-PASS P3-T3 spec** session-a (19:56Z)
- **REVIEW-PASS P3-T3 quality** session-a (19:56Z)
- **DONE P3-T3** session-a (19:56Z) · reviewers: spec ✓ quality ✓
- **CLAIM P3-T1** session-a (19:43Z)
- **DISPATCH-IMPL P3-T1** session-a (19:43Z)
- **REVIEW-PASS P3-T1 spec** session-a (19:49Z)
- **REVIEW-PASS P3-T1 quality** session-a (19:49Z)
- **DONE P3-T1** session-a (19:50Z) · reviewers: spec ✓ quality ✓
- **CLAIM P3-LOCK** session-a (19:42Z)
- **DONE P2-T7** session-a (19:42Z) · verification: GroupCard absent, CSS lint 51 problems (≤58 baseline) ✓
- **REVIEW-PASS P2-T6 quality** session-a (19:41Z) · concern: AC-F12 focus-return depends on Mantine default behavior
- **CLAIM P2-T7** session-a (19:40Z)
- **DISPATCH-IMPL P0-T1** session-a (18:17Z)
- **DISPATCH-IMPL P0-T1** session-a (18:20Z) [round 2]
- **REVIEW-PASS P0-T1 spec** session-a (18:23Z)
- **REVIEW-PASS P0-T1 quality** session-a (18:23Z)
- **CLAIM P0-T2** session-a (18:25Z)
- **DISPATCH-IMPL P0-T2** session-a (18:26Z)
- **REVIEW-PASS P0-T2 spec** session-a (18:28Z)
- **REVIEW-PASS P0-T2 quality** session-a (18:28Z)
- **CLAIM P0-T3** session-a (18:30Z)
- **DISPATCH-IMPL P0-T3** session-a (18:31Z)
- **REVIEW-PASS P0-T3 spec** session-a (18:33Z)
- **REVIEW-QUALITY P0-T3** session-a (18:33Z) [concern noted: exports verified present in committed file]
- **REVIEW-PASS P0-T3 quality** session-a (18:33Z) [false positive cleared]
- **CLAIM P1-T1** session-a (18:35Z)
- **DISPATCH-IMPL P1-T1** session-a (18:36Z)
- **REVIEW-PASS P1-T1 spec** session-a (18:38Z)
- **REVIEW-PASS P1-T1 quality** session-a (18:38Z)
- **CLAIM P1-T2** session-a (18:40Z)
- **DISPATCH-IMPL P1-T2** session-a (18:41Z)
- **REVIEW-PASS P1-T2 spec** session-a (18:43Z)
- **REVIEW-PASS P1-T2 quality** session-a (18:43Z)
- **CLAIM P1-T3** session-a (18:45Z)
- **DISPATCH-IMPL P1-T3** session-a (18:46Z)
- **REVIEW-PASS P1-T3 spec** session-a (18:48Z)
- **REVIEW-PASS P1-T3 quality** session-a (18:48Z)
- **CLAIM P1-T4** session-a (18:50Z)
- **DISPATCH-IMPL P1-T4** session-a (18:51Z)
- **REVIEW-PASS P1-T4 spec** session-a (18:53Z)
- **REVIEW-PASS P1-T4 quality** session-a (18:53Z)
- **CLAIM P1-T5** session-a (18:55Z)
- **DISPATCH-IMPL P1-T5** session-a (18:56Z)
- **REVIEW-PASS P1-T5 spec** session-a (18:58Z)
- **REVIEW-PASS P1-T5 quality** session-a (19:01Z) [round 2]
- **CLAIM P1-T6** session-a (19:02Z)
- **DISPATCH-IMPL P1-T6** session-a (19:03Z)
- **REVIEW-PASS P1-T6 spec** session-a (19:05Z)
- **REVIEW-PASS P1-T6 quality** session-a (19:05Z)
- **CLAIM P2-T1** session-a (19:07Z)
- **DISPATCH-IMPL P2-T1** session-a (19:08Z)
- **DISPATCH-IMPL P2-T1** session-a (19:10Z) [round 2]
- **REVIEW-PASS P2-T1 spec** session-a (19:12Z)
- **REVIEW-PASS P2-T1 quality** session-a (19:13Z)
- **CLAIM P2-T2** session-a (19:14Z)
- **DISPATCH-IMPL P2-T2** session-a (19:15Z)
- **REVIEW-PASS P2-T2 spec** session-a (19:17Z)
- **REVIEW-PASS P2-T2 quality** session-a (19:18Z)
- **CLAIM P2-T3** session-a (19:19Z)
- **DISPATCH-IMPL P2-T3** session-a (19:20Z)
- **REVIEW-PASS P2-T3 spec** session-a (19:22Z)
- **REVIEW-PASS P2-T3 quality** session-a (19:23Z)
- **CLAIM P2-T4** session-a (19:24Z)
- **DISPATCH-IMPL P2-T4** session-a (19:25Z)
- **REVIEW-PASS P2-T4 spec** session-a (19:27Z)
- **REVIEW-PASS P2-T4 quality** session-a (19:28Z)
- **CLAIM P2-T5** session-a (19:29Z)
- **DISPATCH-IMPL P2-T5** session-a (19:30Z)
- **REVIEW-PASS P2-T5 spec** session-a (19:32Z)
- **REVIEW-PASS P2-T5 quality** session-a (19:35Z) [round 2]
- **CLAIM P2-T6** session-a (19:36Z)
- **DISPATCH-IMPL P2-T6** session-a (19:37Z)
- **REVIEW-PASS P2-T6 spec** session-a (19:39Z)
- **REVIEW-QUALITY P2-T6** session-a (19:39Z)
- **DONE P2-T5** session-a (19:35Z) · reviewers: spec ✓ quality ✓
- **DISPATCH-IMPL P2-T5** session-a (19:33Z) [round 2]
- **REVIEW-QUALITY P2-T5** session-a (19:34Z) [round 2]
- **REVIEW-QUALITY P2-T5** session-a (19:32Z)
- **DONE P2-T4** session-a (19:28Z) · reviewers: spec ✓ quality ✓
- **REVIEW-QUALITY P2-T4** session-a (19:27Z)
- **DONE P2-T3** session-a (19:23Z) · reviewers: spec ✓ quality ✓
- **REVIEW-QUALITY P2-T3** session-a (19:22Z)
- **DONE P2-T2** session-a (19:18Z) · reviewers: spec ✓ quality ✓
- **REVIEW-QUALITY P2-T2** session-a (19:17Z)
- **DONE P2-T1** session-a (19:13Z) · reviewers: spec ✓ quality ✓
- **REVIEW-QUALITY P2-T1** session-a (19:12Z)
- **REVIEW-SPEC P2-T1** session-a (19:09Z)
- **DONE P1-T6** session-a (19:06Z) · reviewers: spec ✓ quality ✓
- **REVIEW-QUALITY P1-T6** session-a (19:05Z)
- **DONE P1-T5** session-a (19:01Z) · reviewers: spec ✓ quality ✓
- **DISPATCH-IMPL P1-T5** session-a (18:59Z) [round 2]
- **REVIEW-QUALITY P1-T5** session-a (19:00Z) [round 2]
- **REVIEW-QUALITY P1-T5** session-a (18:58Z)
- **DONE P1-T4** session-a (18:54Z) · reviewers: spec ✓ quality ✓
- **REVIEW-QUALITY P1-T4** session-a (18:53Z)
- **DONE P1-T3** session-a (18:49Z) · reviewers: spec ✓ quality ✓
- **REVIEW-QUALITY P1-T3** session-a (18:48Z)
- **DONE P1-T2** session-a (18:44Z) · reviewers: spec ✓ quality ✓
- **REVIEW-QUALITY P1-T2** session-a (18:43Z)
- **DONE P1-T1** session-a (18:39Z) · reviewers: spec ✓ quality ✓
- **REVIEW-QUALITY P1-T1** session-a (18:38Z)
- **DONE P0-T3** session-a (18:34Z) · reviewers: spec ✓ quality ✓
- **DONE P0-T2** session-a (18:29Z) · reviewers: spec ✓ quality ✓
- **REVIEW-QUALITY P0-T2** session-a (18:28Z)
- **DONE P0-T1** session-a (18:24Z) · reviewers: spec ✓ quality ✓
- **REVIEW-QUALITY P0-T1** session-a (18:23Z)
- **REVIEW-SPEC P0-T1** session-a (18:20Z) [round 2]
- **REVIEW-FAIL P0-T1 spec · TOOL_CATEGORY_MAP only 22 entries, needs 42** session-a (18:19Z)
- **REVIEW-SPEC P0-T1** session-a (18:18Z)
- **CLAIM P0-T1** session-a (18:16Z)
- **ONLINE** session-a (18:15Z)

Event vocabulary (Rev 3 — orchestrator mode):
- `ONLINE` / `OFFLINE` / `IDLE` — session lifecycle.
- `CLAIM <ID>` — orchestrator claimed the task.
- `DISPATCH-IMPL <ID>` — implementer subagent dispatched.
- `REVIEW-SPEC <ID>` / `REVIEW-QUALITY <ID>` — reviewer subagent dispatched.
- `REVIEW-PASS <ID> <spec|quality>` — reviewer approved.
- `REVIEW-FAIL <ID> <spec|quality> · <one-line>` — reviewer returned issues.
- `CHECK-IN <ID> · <state>` — long-running task progress update.
- `DONE <ID> · reviewers: spec ✓ quality ✓` — task complete.
- `ESCALATE <ID> · <reason>` — human attention needed.

- (no events yet — bump when first session comes online)
