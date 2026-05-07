# Test-Suite Reliability Roadmap — narrow / heavy

**Date:** 2026-04-23
**Scope:** HF Model Portal API surface only (9 endpoints in `server/src/routes/models.ts` + 12 `withHint<T>` consumer sites in `src/services/modelPortalApi.ts`).
**Driver:** 4+ production bugs in the portal this cycle were all one recurring pattern — unchecked `as T` cast at an HTTP trust boundary. Typecheck stops at compile time; type assertions have no runtime representation. Two shape-mismatch bugs discovered during the roadmap audit (`TokenStatus`, `RepoTree`) are STILL LIVE on main at time of writing.
**Decisions taken (2026-04-23):** narrow scope (modelPortal only), heavy validation (shared schema source — option 2: new `shared/` workspace), no CI yet, replace env-gated integration tests with tag-gated live tests (keep the coverage, fix the silent-skip), it's OK to run alongside other in-progress work. **Revised after spec-panel review (2026-04-23):** keep live HF integration tests (don't kill them outright); commit to separate ingress/egress schemas; add `PortalError{kind:"shape-drift"}` as a first-class failure mode with a dev-facing banner; redefine success criterion 4 from code-shape grep to behavioral outcome.

---

## TL;DR

Four clusters. Sequenced 0 → (A || B) → C. Drop-in cost estimate: 3 focused sessions.

- **Cluster 0** — immediate live-bug fixes: `TokenStatus` mismatch, `RepoTree` field mismatch, remove stale `resolveFile` fixture. One PR.
- **Cluster A** — kill the `HF_TEST_TOKEN` silent-skip pattern. Add fetch-spy unit tests for `searchModels` / `resolveFile` (deterministic, every-run coverage of *our* code). Rename the existing integration tests to `*.live.test.ts`, tag-exclude them from the default run, and re-use `HF_TOKEN` so they fail loudly if unset. Both layers keep coverage; neither lies about what it tests. Independent of B.
- **Cluster B** — new `shared/` workspace with `@bonobo/shared-schemas`; Zod schemas for all 9 modelPortal endpoints; `z.infer<>` derives TS types. Blocks C.
- **Cluster C** — migrate modelPortal to consume the shared schemas. Runtime `.parse()` at every HTTP boundary in both directions, with ingress and egress schemas deliberately separate (HF's shape never leaks to the client). Introduces `PortalError{kind:"shape-drift"}` as a first-class error with a `<ShapeDriftBanner>` UI surface — silent swallow is NOT the default. Deletes the frontend `src/types/modelPortal.ts` copy; `as T` casts replaced with `.safeParse` + structured logging.

Success state at the end of this roadmap:
- Any type drift between backend producer and frontend consumer of a modelPortal endpoint: (a) fails a backend route test, (b) surfaces a `ShapeDriftBanner` in the browser, (c) emits a structured `{event:"schema-drift"}` log line. Verified by the synthetic-drift trip-wire in Appendix B.
- No env-gated silent-skip tests anywhere in modelPortal test files. Live tests exist as `*.live.test.ts` and fail loudly when HF_TOKEN is unset.
- HF upstream shape change that our portal cares about surfaces one of: a failing `*.live.test.ts` run, or a runtime `PortalError{kind:"shape-drift"}` in dev.
- Ingress and egress schemas are separate; HF adding a field doesn't require a coordinated client bump.

---

## Current-state snapshot

From the audit (2026-04-23):

- Backend: ~368 tests across 14 files, all `bun:test`. No CI workflow exists in this repo.
- Frontend (`src/`): **zero tests.**
- E2E: `playwright.config.ts` exists, `e2e/` dir empty; `bun run test:e2e` runs zero specs.
- modelPortal HTTP surface: 9 endpoints. **4** have shape tests (`models.listShape.test.ts`, added 2026-04-23). **2** have CURRENTLY LIVE mismatches. **3** are structurally matched but untested.
- `withHint<T>` in `src/services/modelPortalApi.ts` is called at 12 sites. Each `T` is an unchecked assertion at line 27 (`(await res.json()) as T`).
- Integration tests for HF (`modelPortal.test.ts:116, 126`) are gated behind `process.env.HF_TEST_TOKEN` — tests silently early-return when unset and report as passing.

### Why typecheck doesn't catch this class of bug

```ts
const data = (await res.json()) as T;  // TS says: trust me bro
```

`as T` is an unchecked assertion. TypeScript has no runtime representation of `T`; the compiler has no way to observe that the JSON payload actually parsed into an object of that shape. A server returning `{ installed: [...] }` instead of `[...]` compiles clean and fails only when `.filter()` is called at runtime. Replacing the cast with a runtime schema (`schema.safeParse(data)`) is the single highest-leverage intervention.

---

## Cluster 0 — Immediate live-bug fixes

Ships as one PR, before the rest of the roadmap. Unblocks real portal features (HF token UI, repo tree listing) that are currently broken on main.

| Item | Touches | Notes |
|---|---|---|
| **Fix `TokenStatus` shape mismatch** | `server/src/routes/models.ts:404-418`, `src/services/modelPortalApi.ts:363` | Backend currently returns `{ set, username?, tier? }`; frontend reads `.configured`/`.valid`. Fix by aligning the backend output to the frontend's `TokenStatus` contract — `{ configured: boolean, valid: boolean \| null, username: string \| null }`. Add a shape test in `routes/models.listShape.test.ts`. |
| **Fix `RepoTree` field mismatch** | `server/src/services/modelPortal.ts:582-598` (TreeEntry), `src/services/modelPortalApi.ts:79-96` (RepoTreeFile) | Backend writes `.path`/`.oid`; frontend reads `.rfilename`. Rename one side to match the other — prefer `.rfilename` since `siblings[].rfilename` is the HF upstream convention. Add a shape test. |
| **Remove stale `resolveFile` fixture** | `server/src/__tests__/services/modelPortal.test.ts:126-132` | The hardcoded `Qwen3-0.6B-Q4_K_M.gguf` no longer exists in the pinned repo. Test 404s against live HF. Simplest: delete the test; it's replaced by a fetch-spy unit test in Cluster A. |

**Risk:** Medium. Fixing `TokenStatus` touches any code that reads `.set` server-side — grep first. `RepoTree` rename touches every consumer of `TreeEntry` in `modelPortal.ts`.

**Verification:**
- Both workspace typechecks clean.
- Manual smoke test via Chrome: open Models tab, click an installable model → repo tree panel populates (not empty). Settings drawer HF token section shows correct state.

---

## Cluster A — Fix the gating pattern, keep live HF tests

Parallel-safe with Cluster B. Independent changes.

**Principle change from the first draft:** we do NOT kill the integration tests. We kill the *gating style* that lets them silently short-circuit. The integration tests are the only thing that notices when HuggingFace changes their API — killing them entirely would trade real-world drift detection for deterministic unit tests that validate *our* code in isolation. Keep both.

| Item | Touches | Notes |
|---|---|---|
| **Add fetch-spy unit tests for `searchModels` and `resolveFile`** | `server/src/__tests__/services/modelPortal.searchModels.test.ts` (new), `modelPortal.resolveFile.test.ts` (new) | Use the pattern from `modelPortal.hfUrlShape.test.ts` (monkey-patch `global.fetch`, record URL, return fake HF response). Asserts OUR code: URL shape, header composition, response parsing logic, error handling on 404/403/429. These run on every `bun test` invocation. |
| **Rename integration tests to `*.live.test.ts`; tag-exclude them** | `modelPortal.test.ts:115-133` → `modelPortal.live.test.ts` (new file) | Separate file name, separate purpose. Default `bun test` glob excludes `**/*.live.test.ts`. Opt-in via a root script: `"test:live": "bun test --test-name-pattern live"` or path: `"test:live": "bun test src/**/*.live.test.ts"`. Failures indicate HF drift, not product regression. |
| **Update the stale `resolveFile` live fixture** | `modelPortal.live.test.ts` | Replace hardcoded `Qwen3-0.6B-Q4_K_M.gguf` with a discovered-at-runtime file (list repo tree, pick first `.gguf` sibling, resolve that). Removes the rot vector. |
| **Remove `HF_TEST_TOKEN` env gate + `RUN_INTEGRATION` sentinel** | `modelPortal.test.ts:116` | Delete the `RUN_INTEGRATION` constant and the `if (!RUN_INTEGRATION) return;` guards. Live tests rely on `HF_TOKEN` in `.env` (same token used at runtime); their absence fails loudly, not silently. |
| **Audit for other env-gated tests** | grep `server/src/__tests__/` for `process.env.*` patterns that early-return | Audit found only `HF_TEST_TOKEN`. Confirm and document. |

**Why both:** Fetch-spy unit tests catch regressions in *our* code on every run, deterministically, without network. Live tests catch HF drift when we intentionally run them (weekly cron, pre-release, or manual `bun run test:live`). Missing HF_TOKEN makes the live runner fail loudly — no silent short-circuit.

**Note on `HF_TOKEN`:** the `.env` token stays for runtime auth (gated models, rate-limit headroom). The test gate (`HF_TEST_TOKEN`) is what this cluster kills; live tests use the same `HF_TOKEN`.

**Risk:** Low. Unit tests deterministic; live tests opt-in.

**Verification:**
- `bun test src/__tests__/services/modelPortal` runs the same coverage regardless of whether `HF_TOKEN` is set, and does NOT include any live-tagged tests.
- `bun run test:live` exercises real HF endpoints; fails loudly if `HF_TOKEN` missing.

---

## Cluster B — Shared-schema infrastructure

Establishes the foundation Cluster C builds on. One session.

| Item | Touches | Notes |
|---|---|---|
| **Create `shared/` workspace** | new `shared/package.json`, `shared/tsconfig.json`, `shared/index.ts`, root `package.json` workspaces array | Package name: `@bonobo/shared-schemas`. Dependency on `zod@^3.24.0` (already in server deps). TS strict, ESM, bun-compatible. |
| **Wire as workspace dep** | `server/package.json`, `src/package.json` | `"@bonobo/shared-schemas": "workspace:*"` in both. Run `bun install` to link. |
| **Vite resolver + tsconfig paths** | `src/vite.config.ts`, `src/tsconfig.json` | Workspace imports should Just Work via Bun, but Vite sometimes needs explicit hints — verify with a minimal smoke import before committing. |
| **Define Zod schemas for the endpoints in scope** (see Appendix A for the enumerated list) | `shared/src/modelPortal.ts` | Schemas: `HFSearchResultSchema`, `InstalledModelSchema`, `UpdateStatusSchema`, `DownloadProgressSchema`, `RepoDetailSchema` (not the RepoInfo vs RepoDetail drift — this is canonical now), `RepoTreeFileSchema`, `TokenStatusSchema`, `StartDownloadResponseSchema`, `GGUFMetadataSchema`, plus the request bodies. Derive TS types via `type HFSearchResult = z.infer<typeof HFSearchResultSchema>`. |
| **Capture one live HF payload per external endpoint as a JSON fixture** | `shared/src/__tests__/fixtures/hf/*.json` | Each fixture is the raw response body from a single live HF call (e.g., `searchModels?q=qwen3&limit=3`). Fixtures ARE the ground truth that schemas are written against. When HF drifts, refreshing the fixture becomes a deliberate action that surfaces the drift in a PR diff. |
| **Schema test** | `shared/src/__tests__/schemas.test.ts` | For each schema: (a) `expect(() => Schema.parse(fixture)).not.toThrow()` against the canonical HF fixture captured above; (b) round-trip a synthetic example. Without (a), schemas are fiction — they pass their own unit tests but don't match what HF actually sends. |

**Naming convention** (decide in PR): `FooSchema` for the Zod schema, `Foo` for the derived TS type, `Foo` exported from `shared/index.ts` alongside the schema.

**Risk:** Medium. New workspace wiring interacts with Bun workspace resolution, Vite bundling, and both tsconfigs. Ship + verify both `dev` and `bun test` before moving to C.

**Verification:**
- `bun install` at repo root resolves cleanly.
- `bun run dev` starts with no warnings about unresolvable imports.
- `cd server && bun test` and `cd src && bun run typecheck` both pass.
- The `shared/` schemas test passes.

---

## Cluster C — Migrate modelPortal to shared schemas

Depends on B. Two focused passes (backend first, frontend second) to keep review surface small.

### Load-bearing design decision: ingress ≠ egress

**Ingress schemas** describe what HF sends us (external contract, owned by HF). **Egress schemas** describe what our API sends to the frontend (internal contract, owned by us). They are deliberately separate types. The server transforms ingress → egress inside service functions (`searchModels`, `getRepoInfo`, etc.).

Why this matters: if HF adds a new field to their response tomorrow, the INGRESS schema accepts it (via `z.object({...}).passthrough()` or `.catchall`) but the EGRESS schema doesn't leak it to the frontend unless we explicitly add it. That means HF shape changes don't force coordinated client-server releases for fields we don't care about. It also means the frontend never depends on HF's exact shape — only on our projected shape.

This is committed-to NOW (not deferred to the execution session) because it shapes the entire Cluster C pattern.

### C.1 — Backend: validate HF responses on ingress

| Item | Touches | Notes |
|---|---|---|
| **Parse HF response in `searchModels`** | `server/src/services/modelPortal.ts:489-528` | Replace `(await res.json()) as Array<Record<string, unknown>>` with `HFModelListResponseSchema.parse(await res.json())`. HF's actual response envelope may differ from our model — define the schema from observation, not from guess. |
| **Parse HF response in `getRepoInfo`** | `:534-555` | Same pattern. |
| **Parse HF response in `getRepoTree`** | `:578-598` | Same pattern. |
| **Parse HF response in `resolveFile`** | `:600-631` | HEAD headers, not body — parse header dictionary via a schema where reasonable, or leave headers alone and just rely on tests. |

### C.2 — Backend: emit validated responses on egress

| Item | Touches | Notes |
|---|---|---|
| **Response-validation middleware OR explicit `.parse()` at route handlers** | `server/src/routes/models.ts` | Decide: Hono `validator` middleware on each route's response (reads cleanly, catches drift during dev), OR a simple `c.json(schema.parse(body))` wrapper helper. Prefer the helper — less hidden control flow. |
| **Apply to all 9 modelPortal endpoints** | same file | Every endpoint now has a sanity gate on the way out. If server code accidentally omits a field, the route 500s rather than shipping a silently-broken payload. |

### C.3 — Frontend: replace `withHint<T>` with schema-parsing variant + error propagation

| Item | Touches | Notes |
|---|---|---|
| **Introduce `PortalError` with error kinds** | `src/services/modelPortalApi.ts` (new class or discriminated union) | Kinds: `"shape-drift"` (NEW — schema parse failed), `"needs-token"`, `"gated"`, `"ratelimit"`, `"http-error"`. Replaces the current bare `Error` thrown inside `withHint`. |
| **Rewrite `withHint`** | `src/services/modelPortalApi.ts:15-29` | Signature: `withHint<T>(res: Response, schema: z.ZodType<T>): Promise<{data: T, tokenHint: TokenHint \| null}>`. Uses `.safeParse` on the JSON; on failure, throws `new PortalError({kind: "shape-drift", endpoint, issues: result.error.issues})`. Error message includes the first issue's `path` for self-documenting output ("backend returned object at `.updates`; expected array"). |
| **Store consumes `PortalError` explicitly** | `src/stores/modelsStore.ts` | The `try/catch` in every action handler must now branch on `err.kind`. For `"shape-drift"`: set a new store field `shapeDriftError: {endpoint, detail}` and surface in UI (toast or banner). Silent catch is the failure mode Cluster C prevents — don't reintroduce it. |
| **`shape-drift` UI surface** | `src/views/models/ModelsPage.tsx` (or a new `<ShapeDriftBanner>`) | When `shapeDriftError !== null`, render a persistent banner: "Developer error: backend shape drift on `/api/models/updates`. Expected array at root, got object. Check server build." Never auto-clear — dismiss-only. This is explicitly a developer-facing warning, not a user-facing error. |
| **Structured log on both ends** | backend error handler + frontend `PortalError` constructor | On shape-drift, log `{event: "schema-drift", endpoint, direction, issues: issues.slice(0, 3)}` via existing `logger.warn` (backend) and `console.warn` (frontend). Makes post-incident grep possible. |
| **Migrate consumer sites** (count TBD — see Appendix A) | same file | Each call site passes the schema. Types derived from schema. Frontend no longer maintains `src/types/modelPortal.ts` as a copy. |
| **Remove frontend type drift** | `src/types/modelPortal.ts` | Either delete and re-export from `@bonobo/shared-schemas`, or keep as a tiny `export type { ... } from "@bonobo/shared-schemas"` file. |

### C.4 — Tests

| Item | Touches | Notes |
|---|---|---|
| **Extend `routes/models.listShape.test.ts`** | same file | Replace hand-rolled `Array.isArray(body)` asserts with `Schema.parse(body)`. The shape contract becomes a schema-equality contract. |
| **New `routes/models.shapeContract.test.ts`** | new file | One test per endpoint: happy-path response parses through the shared schema without throwing. |
| **Kill `src/types/modelPortal.ts` tests** if any | none exist today | Just note: frontend types no longer diverge from backend; no separate test needed. |

**Risk:** Medium-High. Touches all 12 `withHint<T>` call sites and every modelPortal route. Do C.1 → C.2 → C.3 sequentially, verifying after each. Don't bundle.

**Verification gate before each sub-cluster:**
- Both typechecks clean.
- Full `bun test src/__tests__/services/modelPortal src/__tests__/routes/models` green.
- Manual: open Models tab in Chrome, verify Browse / Installed / Updates all render; run a search; click Updates tab. Console clean.

---

## Sequencing diagram

```
Cluster 0  ─── one PR ───►  main  (live bug fixes, unblocks Portal)
                            │
            ┌───────────────┴───────────────┐
            │                               │
      Cluster A                       Cluster B
   (kill gated tests)         (shared schema workspace)
            │                               │
            └───────────────┬───────────────┘
                            │
                         Cluster C
                    (migrate modelPortal)
                            │
                         ✓ done
```

Clusters A and B are independent — parallel-safe. C depends on B. All can run alongside other in-progress work per user direction (the unexpected working-tree modifications to `src/App.tsx`, `src/vite.config.ts`, and `src/components/api-chart/` remain untouched).

---

## Decision points remaining (for the execution session, not this doc)

- **Exact Zod schema layout in `shared/`** — single `modelPortal.ts` file or split by resource? Recommend single file for now; split if it grows past ~300 lines.
- **Response validation style** — Hono middleware vs inline helper? Recommend inline helper (`c.jsonValidated(schema, body)`) for discoverability.
- **`safeParse` vs `parse` in the frontend** — `safeParse` lets us show a useful error toast vs `parse` which throws. Recommend `safeParse` in `withHint` so the error has context.
- **Backend ingress vs egress schema symmetry** — if backend ingests HF via schema A and emits schema B to the frontend, are those the same schema? They might differ (we drop fields, we add computed fields like `presetId`). Define the egress schema independently; the ingress one is for HF's contract.

---

## Out of scope for this roadmap

Deferred; named so they don't drift in:

- **CI workflow setup** (Gitea Actions or otherwise). No CI today; adding it is a separate decision.
- **Frontend test runner** (Vitest, @testing-library). Would unlock Zustand store tests for `modelsStore.ts` actions, but crosses the narrow-scope boundary.
- **E2E test skeleton**. `e2e/` directory is empty; `playwright.config.ts` is wired. Adding actual specs is its own initiative.
- **Shape tests for routes outside modelPortal** (`/api/llama/*`, `/api/ssh/*`, `/api/chat`, etc.). These use the same unchecked `fetchJson<T>` escape hatch at `src/services/api.ts:56` — same class of bug, same fix pattern, but deferred by the narrow-scope decision.
- **Shared schemas for non-modelPortal APIs**. Same reason.
- **`llamaManager` module-poisoning workaround cleanup** (audit found `isRealManager` guard). Real problem, not in modelPortal surface.

These are all genuine tech debt. Flag them on a future roadmap; don't scope-creep this one.

---

## Success criteria — how we know the roadmap is done

1. Both workspace typechecks clean.
2. `cd server && bun test src/__tests__/services/modelPortal src/__tests__/routes/models` passes with `HF_TEST_TOKEN` UNSET and does NOT include any `*.live.test.ts` files.
3. `bun run test:live` (new root script) hits real HF and succeeds when `HF_TOKEN` is set; fails loudly (not silently) when unset.
4. **Synthetic-drift regression trip-wire (the load-bearing outcome check):** temporarily wrap one endpoint response in `{wrapped: ...}` server-side. Before reverting, all three of the following MUST observably happen:
   - `bun test src/__tests__/routes/models` fails with a Zod error naming the endpoint path.
   - A live browser session renders the `ShapeDriftBanner` with the drifted endpoint name.
   - Server logs show a `{"event":"schema-drift", "endpoint":"...", "direction":"egress", "issues":[...]}` record.
   Then revert. The exact mutation + expected failure output is in Appendix B.
5. All endpoints in Appendix A (category "in scope") parse through a `@bonobo/shared-schemas` schema on both emit (server) and consume (client).
6. `shared/src/modelPortal.ts` is the single source of truth for modelPortal types; `src/types/modelPortal.ts` is either deleted or a re-export shim.
7. Manual smoke test: open Models tab → Browse / Installed / Updates all render without console errors; run a search, click a model, see real file list; Settings HF-token section reads correct state; `ShapeDriftBanner` not visible.
8. `grep -rn "as \\w\\+> = await res.json\\|as \\w\\+$" src/services/modelPortalApi.ts` returns zero matches — `as T` casts on HTTP responses are gone (this is a code-shape check supplementing, not replacing, criterion 4).

---

## Files of record

- This roadmap: `docs/superpowers/plans/2026-04-23-test-suite-reliability-roadmap.md`
- Shape-test template: `server/src/__tests__/routes/models.listShape.test.ts`
- Fetch-spy template: `server/src/__tests__/services/modelPortal.hfUrlShape.test.ts`
- Prior session context: `docs/superpowers/plans/2026-04-23-hf-model-portal-v2-session-2-status.md`

---

## Appendix A — modelPortal endpoint enumeration (scope audit)

The first draft of this roadmap said "9 endpoints." That was eyeballed from the shape-coverage table, which only covered GETs with non-trivial response bodies. The actual handler count in `routes/models.ts` is ~15. Here's the full enumeration with scope classification.

**In scope for shared schemas (egress):**
1. `GET /api/models/search` — `HFSearchResult[]`
2. `GET /api/models/repo/:owner/:repo` — `RepoDetail`
3. `GET /api/models/repo/:owner/:repo/tree` — `RepoTreeFile[]`
4. `GET /api/models/inspect` — `InspectResponse`
5. `POST /api/models/download` — `StartDownloadResponse`
6. `GET /api/models/installed` — `InstalledModel[]`
7. `POST /api/models/scan` — `{adopted, orphans}`
8. `GET /api/models/updates` — `UpdateStatus[]`
9. `POST /api/models/updates/check` — `UpdateStatus[]`
10. `GET /api/models/hf-token/status` — `TokenStatus`
11. `POST /api/models/update` — `StartDownloadResponse` (shares shape with #5)

**Also in scope (request bodies):**
12. `POST /api/models/download` request body
13. `POST /api/models/update` request body
14. `PUT /api/models/hf-token` request body

**Out of scope (no JSON body to validate):**
- `DELETE /api/models/installed/:owner/:repo/:filename` — returns `{ok: true}` or `{error}`
- `DELETE /api/models/download/:bundleId` — same
- `POST /api/models/download/:bundleId/pause` — same
- `POST /api/models/download/:bundleId/resume` — same
- `GET /api/models/download/:bundleId/progress` — SSE stream (event shape is a separate contract — out of scope for this roadmap; flag for future work)

**Ingress scope (HF upstream, schema separate from egress):**
- `GET ${HF_API}/api/models` (search)
- `GET ${HF_API}/api/models/:id` (repo info)
- `GET ${HF_API}/api/models/:id/tree/:rev` (tree paginated via Link header)
- `HEAD ${HF_API}/:id/resolve/:rev/:file` (resolveFile — header-only, schema may be impractical)
- `GET ${HF_API}/api/whoami-v2` (token validation)

Total egress schemas: ~11. Total ingress schemas: ~4. Load is larger than the "9" in the first draft but still bounded.

---

## Appendix B — Synthetic-drift regression procedure

This is the exact procedure referenced in success criterion #4. Run it before claiming the roadmap is done.

**Mutation (apply, don't commit):**

```diff
--- a/server/src/routes/models.ts
+++ b/server/src/routes/models.ts
 modelRoutes.get("/models/updates", (c) => {
-  return c.json(getCachedUpdates());
+  return c.json({ wrapped: getCachedUpdates() });
 });
```

**Expected failures (all three must happen):**

1. `bun test src/__tests__/routes/models` — one failure:
   ```
   expect(received).toBe(expected)
     at GET /api/models/updates — array shape contract
     Expected schema: UpdateStatusListSchema
     Received: object { wrapped: [...] }
     Zod path: ""  (root)
   ```

2. Browser session (reload `/`, open Models tab): within 2 seconds, a top-of-panel banner appears reading approximately:
   > Developer error: shape drift on `/api/models/updates` — expected array, got object with key `wrapped`.

3. Server stderr contains a line:
   ```
   {"level":"warn","event":"schema-drift","endpoint":"/api/models/updates","direction":"egress","issues":[{"path":[],"message":"Expected array, received object","code":"invalid_type"}]}
   ```

**Revert:** `git checkout -- server/src/routes/models.ts`. Confirm banner dismisses and test passes.

If any of the three expected failures do NOT happen, the roadmap is incomplete — the reliability property it exists to establish is not actually in place.

---

## Appendix C — Dev-loop notes

**Shared-schema edit dev-loop:** when `shared/src/modelPortal.ts` changes, both the server dev server and Vite dev server must pick up the change. Bun workspaces handle this via symlinked `node_modules` entries, but hot-reload behavior is runner-specific:

- Server (`bun run dev:server` — Bun `--hot`): picks up changes automatically.
- Frontend (Vite): schema changes usually trigger full reload; in rare cases Vite's dep pre-bundling caches the old version. If frontend behavior seems stuck on an older schema, `rm -rf src/node_modules/.vite` and restart Vite.

**No version-skew risk in production** because both workspaces are bundled at build time from the same checkout. This is a dev-loop concern only.

**Zod version policy:** pin `zod@^3.24.0` in `shared/package.json`. Zod v4 migration is explicitly future work (breaking changes in `.safeParse` error shape that the `ShapeDriftBanner` formatting depends on).
