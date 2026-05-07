# Project Reorder Failure — Investigation, Fix, and Hardening Roadmap

> **Status:** Complete. Root cause confirmed end-to-end against the pre-fix
> code, fix locked in by a regression test suite, validation hardening
> applied. Last updated 2026-04-26.

## Symptom

Drag-and-drop reordering of projects in the UI failed with a "Reorder failed"
toast. The original report of an HTTP 400 status was inaccurate: end-to-end
reproduction (see Track A below) showed the actual response was **404 Not
Found**, not 400. The first version of this document recorded the symptom
from memory rather than from the live request and propagated that error.

## Root Cause

`PATCH /api/projects/reorder` was being matched by the `PATCH /api/projects/:id`
handler — Hono v4's `SmartRouter`/`RegExpRouter` matches in **registration
order** when both a parameterised and a static route could match the path,
and the parameterised route was registered first.

### Reproduction (Track A)

A self-contained reproduction with the real Zod schemas and a stubbed
project store (Hono v4.7) confirmed the broken flow:

```
PATCH /api/projects/reorder { orderedIds: [...] }
  → matched PATCH /:id with id="reorder"
  → patchSchema.safeParse({ orderedIds: [...] })  → SUCCESS
     (all fields optional; unknown keys stripped → parsed.data = {})
  → updateProject("reorder", {})                  → returns null (no such row)
  → response: 404 Not Found
```

There is no path through the broken code that produces 400 — `patchSchema`
strips unknown keys rather than rejecting them, so Zod validation passed and
the route reached the database lookup before returning 404. The original
"400" symptom report was wrong; the real failing status code was 404.

The same shadowing rule already explains the inline ordering comments in
this file for `/projects/script-by-path`, `/projects/list-dirs`, and
`/projects/by-conversation/:convId`, all of which were registered above
`/projects/:id` from the start.

## Fix

`PATCH /projects/reorder` and its Zod schema were moved above all `/:id`
route registrations in `server/src/routes/projects.ts`:

```typescript
// POST /projects                           — line 94
// PATCH /projects/reorder  (must be first) — line 120
// GET   /projects/:id                      — line 132
// PATCH /projects/:id                      — line 145
// DELETE /projects/:id                     — line 158
```

## Hardening (Track D)

The reorder route originally accepted any payload that passed
`z.array(z.string().min(1))` and silently no-op'd unknown ids
(`UPDATE … WHERE id=?` returns 0 rows for non-existent UUIDs). Two new
guards were added in the route handler:

| Input                              | Old behaviour              | New behaviour            |
|------------------------------------|----------------------------|--------------------------|
| `{ orderedIds: [a, b, c] }` (good) | 200, reorders              | 200, reorders            |
| `{ orderedIds: [] }`               | 200, no-op                 | 200, no-op (unchanged)   |
| `{ orderedIds: [a, "unknown"] }`   | **200, partial silent**    | **400, error.unknown**   |
| `{ orderedIds: [a, b, a] }`        | **200, last-write-wins**   | **400, error.duplicate** |
| `{ orderedIds: [a, ""] }`          | 400 (Zod, `.min(1)`)       | 400 (Zod, unchanged)     |
| `{ foo: 1 }`                       | 400 (Zod, missing field)   | 400 (Zod, unchanged)     |
| Malformed JSON                     | 400 (catch)                | 400 (catch, unchanged)   |

The handler does **not** bump `updated_at` on reorder — the secondary sort
in `listProjects()` is `ORDER BY position ASC, updated_at DESC`, so the
explicit `position` always wins over timestamp. Bumping every project's
timestamp on every drag would also pollute "recently changed" semantics
elsewhere.

## Audit (Track C)

A grep audit of every file under `server/src/routes/` (24 files, ~4400
lines) for any HTTP verb where a static segment is registered after a
same-prefix `:param` route returned **zero matches**. The reorder bug was
the only instance of this class. The audit script lives in commit history;
re-run on schema changes by listing all `(verb, path)` pairs per file and
flagging same-verb same-length pairs where position *k* is `:param` in the
earlier registration and a static segment in the later one.

## Lock-in (Track B)

`server/src/__tests__/routes/projects.test.ts` (13 tests, ~80 ms) covers:

1. **Hono routing precedence demo** — two self-contained routers (param-first
   vs. static-first) prove the rule is registration-order dependent. If a
   future Hono version changes precedence, this test fails first and the
   inline comment in `projects.ts` can be re-examined.
2. **Real reorder route** — happy path, empty array no-op, unknown id
   (400), duplicate ids (400), missing key (400), wrong type (400), empty
   string id (400), malformed JSON (400).
3. **Real `:id` route** — 404 for missing id, 200 for existing.

Re-running with the route registration block moved back below `/:id` flips
the precedence test red, so the test doubles as a tripwire.

## Doc-cleanup notes (Track E)

- The original document claimed "129 pre-existing test failures (unrelated
  to this fix)". The actual current baseline (after this work) is **122
  failing tests across 126 files**, none touching `routes/projects.ts` or
  `services/stores/projectStore.ts`. The earlier number was unverified; it
  is dropped from this rewrite.
- The original document flagged `await` on `reorderProjects()` as missing.
  It was already absent in the source — the observation was based on a
  stale read.
- The drag-formula difference between `ProjectsView` and `ChatTabBar` is
  unrelated to this bug class and is dropped from the writeup.

## Roadmap status

| Track | Goal                                          | Status     |
|-------|-----------------------------------------------|------------|
| A     | Reproduce pre-fix flow, capture actual status | ✅ done     |
| B     | Lock fix with regression tests                | ✅ done     |
| C     | Audit codebase for the same bug class         | ✅ done (0) |
| D     | Harden orderedIds validation                  | ✅ done     |
| E     | Rewrite this doc with verified findings       | ✅ done     |

## Files Changed

| File | Change |
|------|--------|
| `server/src/routes/projects.ts` | Moved `PATCH /projects/reorder` above all `/:id` routes; added duplicate-id and unknown-id validation guards |
| `server/src/__tests__/routes/projects.test.ts` | New 13-test suite covering route precedence, reorder happy/sad paths, and `:id` precedence sanity |
| `docs/investigations/project-reorder-failure.md` | Rewritten with verified findings and roadmap (this file) |

## Full Call Chain (for reference)

1. **Frontend drag-drop** (`ProjectsView.tsx:144-157`): computes new order
   via `insertIdx = dropIdx > dragIdx ? dropIdx - 1 : dropIdx`, calls
   `reorder(ids)`
2. **Hook** (`useProjects.ts:82-88`): `reorder(orderedIds)` →
   `apiReorder(orderedIds)`
3. **API client** (`projectApi.ts:118-125`): `reorderProjects(orderedIds)` →
   `PATCH /api/projects/reorder` with `{ orderedIds }`
4. **Auth wrapper** (`api.ts:25-48`): adds `Authorization: Bearer <token>`
5. **Route** (`routes/projects.ts:120`): matches static
   `PATCH /projects/reorder`, validates Zod schema, validates uniqueness
   and existence, calls `reorderProjects()`
6. **Store** (`services/stores/projectStore.ts:285`): updates `position`
   for each id in a SQLite transaction
