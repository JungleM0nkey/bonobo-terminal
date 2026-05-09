# `services/chat` Refactoring Roadmap

> Status: **Complete** — all phases shipped. Archived.
> Scope: `server/src/services/chat/**` only.
> Goal: reduce monoliths, sharpen module boundaries, and introduce a clean
> subfolder structure that mirrors the actual chat pipeline phases.

---

## 1. Current state (snapshot)

Total: **4,984 LOC** across 27 files. Two subfolders already exist
(`heuristics/`, `postRound/`) and are well-sized — they're the template we
should extend.

| File | LOC | Role | Health |
|------|-----|------|--------|
| `roundExecutor.ts` | **720** | Single round: stream consumption, tool batch exec, stuck detection, error classification | 🔴 monolith — 4 concerns in 1 file |
| `roundLoop.ts` | **591** | Multi-round driver: pre-round context layers + post-round decision routing | 🟠 mixes context prep with loop control |
| `orchestrationPrep.ts` | **591** | Pre-orchestration: model readiness, preset resolve, tool select, system prompt assembly, image resize, finalize | 🔴 grab-bag (8 exports, ~10 imports of unrelated services) |
| `streamInterceptor.ts` | **580** | Single class with 8 responsibilities: SSE parse, tag extraction, tool-call XML parse, thinking parse, JSON repair, arg preview, finish-reason logic | 🔴 god-class |
| `fallbackRouter.ts` | **501** | Streaming round attempt + remote→local fallback + auto-restart retry | 🟠 3 attempt strategies in one file |
| `contextManager.ts` | **420** | Token estimate, content truncation, group/trim, smart-trim (semantic), `isCodeRelated` | 🟠 mixes pure utils with semantic logic |
| `chatOrchestrator.ts` | **279** | Top-level entry; mostly delegation | 🟢 healthy facade |
| `streamReader.ts` | **249** | SSE pump + callbacks | 🟢 focused |
| `conversationCompactor.ts` | **244** | Rolling summary | 🟢 focused |
| `toolResultAger.ts` | **116** | Truncate old tool results | 🟢 |
| `streamingArgExtractor.ts` | **96** | Partial-arg preview parser | 🟢 |
| `stuckDetector.ts` | **85** | Repeated-tool-call detector | 🟢 |
| `toolCallParser.ts` | **62** | XML tool-call parsing | 🟢 |
| `orchestratorConstants.ts` / `orchestratorMessages.ts` | 33 / 26 | Constants/messages | 🟢 |
| `compactionFlag.ts` / `retryBudget.ts` | 23 / 23 | Tiny shared state | 🟢 |
| `heuristics/*` (3 files) | 107 | Pluggable pre-round heuristics | 🟢 great pattern |
| `postRound/*` (8 files) | 222 | Decide-* post-round actions + emitters | 🟢 great pattern |

---

## 2. Target subfolder structure

The pipeline already has clear phases. Promote each phase to its own folder:

```
services/chat/
├── chatOrchestrator.ts          # entry/facade (unchanged surface)
├── index.ts                     # re-export public API only
│
├── prep/                        # ← was orchestrationPrep.ts (591 LOC)
│   ├── index.ts                 # re-exports prepareOrchestration
│   ├── modelReadiness.ts        # waitForModelReady, ensureModelReady
│   ├── presetResolver.ts        # getActivePreset, useNativeToolCalling, resolveRemoteConfig
│   ├── toolSelection.ts         # selectAndAugmentTools (skills/CLI/sub-agent augment)
│   ├── contextAssembly.ts       # gatherConditionalContext (terminal/SSH/memory/repomap)
│   ├── payloadBuilder.ts        # assembleRequestPayload + SamplingParams
│   ├── imageResize.ts           # resizeImageContent
│   ├── finalize.ts              # finalizeStream, estimateFallbackUsage, isConnectionError
│   └── prepareOrchestration.ts  # thin composer (~100 LOC)
│
├── transport/                   # ← was fallbackRouter.ts + streamReader.ts
│   ├── index.ts
│   ├── streamConfig.ts          # getStreamConfig, createRoundAbortController
│   ├── attemptRequest.ts        # attemptLLMRequest (primary path)
│   ├── localFallback.ts         # attemptLocalFallback
│   ├── autoRestartRetry.ts      # attemptAutoRestartRetry
│   ├── streamReader.ts          # readLLMStream (moved as-is)
│   └── types.ts                 # StreamRoundConfig, LLMRequestParams, FallbackContext, LLMRequestResult
│
├── parsing/                     # ← was streamInterceptor.ts (580 LOC)
│   ├── index.ts                 # exports StreamInterceptor facade
│   ├── streamInterceptor.ts     # thin orchestrator (~150 LOC) holding state
│   ├── tagExtractor.ts          # extractTaggedContent + checkPartialTag (pure)
│   ├── toolCallContentParser.ts # parseToolCallContent (XML in delta.content)
│   ├── thinkingParser.ts        # parseThinkingContent
│   ├── toolCallAccumulator.ts   # native delta.tool_calls assembly + repair on flush
│   ├── xmlRescue.ts             # rescueXmlToolCalls (post-stream salvage)
│   ├── argPreview.ts            # streaming-arg preview accumulation
│   ├── toolCallParser.ts        # (moved as-is) — single-block XML parser
│   └── streamingArgExtractor.ts # (moved as-is)
│
├── round/                       # ← was roundExecutor.ts (720 LOC)
│   ├── index.ts                 # exports executeRound
│   ├── executeRound.ts          # main loop (~250 LOC) — read stream + dispatch
│   ├── roundState.ts            # RoundStateStore + Round* interfaces
│   ├── argDeltaThrottle.ts      # the 80ms tool_call_delta buffer (~60 LOC inline today)
│   ├── toolBatchExecutor.ts     # executeToolBatch
│   ├── stuckDetection.ts        # processStuckDetection (wraps ../stuckDetector)
│   ├── streamErrorClassifier.ts # classifyAndReportStreamError
│   └── discoveryTools.ts        # DISCOVERY_TOOLS, isCliDiscoveryCommand, char limits
│
├── loop/                        # ← was roundLoop.ts (591 LOC)
│   ├── index.ts                 # exports runRoundLoop, LoopOutcome, RoundLoopDeps
│   ├── runRoundLoop.ts          # main driver (~250 LOC)
│   ├── compressAndTrim.ts       # 3-layer context compression (ageToolResults → compact → trim)
│   ├── postRoundRouter.ts       # handlePostRoundOutcome + toAction
│   └── telemetryWrap.ts         # withRoundTelemetry
│
├── context/                     # ← was contextManager.ts (420 LOC) + compactor + ager
│   ├── index.ts
│   ├── tokenEstimator.ts        # estimateTokens, estimateMessagesTokens (pure)
│   ├── truncate.ts              # truncateContent, truncateToolResults
│   ├── budget.ts                # computePromptBudget
│   ├── messageGrouping.ts       # buildGroups, MessageGroup, trimMessages
│   ├── smartTrim.ts             # smartTrimMessages (semantic, async, embeds)
│   ├── codeDetection.ts         # isCodeRelated, CODE_RELATED_PATTERN
│   ├── conversationCompactor.ts # (moved as-is)
│   └── toolResultAger.ts        # (moved as-is)
│
├── heuristics/                  # already exists — keep
├── postRound/                   # already exists — keep
│
└── shared/                      # tiny shared state (currently top-level)
    ├── compactionFlag.ts
    ├── retryBudget.ts
    ├── orchestratorConstants.ts
    └── orchestratorMessages.ts
```

Result: every file ≤ ~300 LOC, every folder owns one phase, the orchestrator
file becomes a one-page wiring diagram of imports.

---

## 3. Top break-up candidates (ranked)

### 🥇 #1 — `streamInterceptor.ts` (580 LOC, single class, 8 jobs)

Highest value: it's a god-class with no internal seams beyond `private`
methods. Each method is already pure-ish (`extractTaggedContent`,
`parseToolCallContent`, `parseThinkingContent`, `checkPartialTag`,
`rescueXmlToolCalls`).

**Plan:** extract pure parsers into `parsing/*.ts`. The class shrinks to a
state-holder that delegates. Net: 1 × 580 → 1 × ~150 + 6 × ~60-80, each
unit-testable in isolation. **No behavior change.**

### 🥈 #2 — `roundExecutor.ts` (720 LOC)

Four concerns clearly visible from exports: state store, the executor itself,
tool batch execution, and stream-error classification. Plus an inline ~80-line
arg-delta throttle that has nothing to do with the rest.

**Plan:** lift `RoundStateStore` to `round/roundState.ts`, the throttle to
`round/argDeltaThrottle.ts`, `executeToolBatch` and `classifyAndReport*` to
their own files. `executeRound` ends up ~250 LOC of pure orchestration.

### 🥉 #3 — `orchestrationPrep.ts` (591 LOC, 8 exports, grab-bag)

The file's own header lists 8 exports with no shared theme. The internal
helpers (`selectAndAugmentTools`, `gatherConditionalContext`,
`assembleRequestPayload`) are the actual workhorses and each merits a file.

**Plan:** turn into `prep/` folder. The new `prep/prepareOrchestration.ts`
becomes a ~100-line composer. This gives the biggest readability win because
the entry-point function is currently buried at line 457.

### #4 — `roundLoop.ts` (591 LOC)

Three responsibilities: pre-round 3-layer context compression, the loop
itself, and post-round decision routing.

**Plan:** extract `compressAndTrim` (Layers 1-3) to `loop/compressAndTrim.ts`
and `handlePostRoundOutcome` to `loop/postRoundRouter.ts`. Loop driver
shrinks to ~250 LOC.

### #5 — `fallbackRouter.ts` (501 LOC)

Three attempt strategies (primary, local fallback, auto-restart) plus
config/types. Each attempt is already a separate `async function`.

**Plan:** one file per attempt strategy under `transport/`. Co-locate
`streamReader.ts` here since it's the actual transport read.

### #6 — `contextManager.ts` (420 LOC)

Mixes pure token math (sync, no deps) with semantic trimming (async, embeds,
summarizer). These have very different test profiles.

**Plan:** split pure math (`tokenEstimator`, `truncate`, `budget`,
`messageGrouping`, `codeDetection`) from `smartTrim`. Move all of `context/`
including the already-focused `conversationCompactor` and `toolResultAger`.

---

## 4. Phased execution plan

Each phase is independently mergeable, behavior-preserving, and validated by
the existing test suite + `tsc --noEmit`.

### Phase 0 — Safety net (½ day)
- Snapshot exports of every file (public API audit).
- Add a top-level `services/chat/index.ts` re-exporting the current public
  surface. **All future moves go through this barrel** so external imports
  never break.
- Verify with `grep -r "from .*services/chat/" src` that callers only import
  from the documented surface (`chatOrchestrator`, a few types, maybe
  `contextManager.estimateTokens`). Update outliers to import from `index.ts`.

### Phase 1 — `shared/` move (low risk)
Move the four tiny constants/state files. Mechanical rename + import updates.
Smallest possible PR to validate the index-barrel approach end-to-end.

### Phase 2 — `context/` extract (contextManager split)
Highest churn-to-risk ratio: pure functions, easy to test. Split
`contextManager.ts` into 6 files; move `conversationCompactor.ts` and
`toolResultAger.ts` into the new folder.

### Phase 3 — `parsing/` extract (StreamInterceptor break-up)
Headline win. Extract pure parsers first (no class change), then thin the
class. Add unit tests for each extracted parser as we go — they're trivial
to test once isolated.

### Phase 4 — `transport/` extract (fallbackRouter split)
Split the three attempt strategies + move streamReader.

### Phase 5 — `round/` extract (roundExecutor split)
Lift state store + throttle + tool-batch + error classifier.

### Phase 6 — `loop/` extract (roundLoop split)
Extract 3-layer compression + post-round router.

### Phase 7 — `prep/` extract (orchestrationPrep split)
Largest file-count change but mostly mechanical. Save for last because it
touches the most external services and benefits from earlier folder
conventions being settled.

### Phase 8 — Cleanup
- Delete the old top-level files (now empty re-exports if anything remains).
- Remove the temporary index-barrel re-exports added in Phase 0 once external
  imports are updated to the new paths.
- Update any README/architecture docs.

---

## 5. Non-goals (explicitly out of scope)

To avoid scope creep this roadmap is **structural only**:

- ❌ No behavior changes, even ones we might want.
- ❌ No new abstractions / interfaces / DI containers — code stays as plain
  functions and the existing `RoundLoopDeps` pattern.
- ❌ No renaming of public APIs (`orchestrateChat`, `runRoundLoop`,
  `executeRound`, `prepareOrchestration` keep their names).
- ❌ No test rewrites — only additive tests for newly isolated pure units.
- ❌ Don't touch `heuristics/` or `postRound/` — they're already correct.

---

## 6. Risk register

| Risk | Mitigation |
|------|------------|
| Hidden circular imports surface during split | Phase 0 barrel + dependency-cruiser pass before each phase |
| External imports reach into private internals | Phase 0 audit catches these; fix before moving anything |
| Behavior drift in StreamInterceptor (parser order matters) | Extract pure helpers first without changing call order; class-internal call sites untouched |
| Test gaps on roundExecutor's throttle / error classifier | Add focused unit tests as part of Phase 5 |
| Merge conflicts with in-flight feature work | Keep phases small and merge weekly; avoid touching the same files twice |

---

## 7. Definition of done

- All files in `services/chat/**` ≤ 300 LOC (target) / 400 LOC (hard cap).
- Each subfolder has an `index.ts` documenting its public surface.
- `chatOrchestrator.ts` reads as a one-screen wiring file.
- No file mixes "pure utilities" with "async I/O" responsibilities.
- `tsc --noEmit` clean and existing test suite green at every phase
  boundary.
