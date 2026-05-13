# Project Dev Server — Multi-Agent Review

**Date:** 2026-05-13
**Scope:** 18 commits (a9d7278 → 8d1c947) implementing the `projectRunner` subsystem
**Reviewers:** 6 specialist agents in parallel — sandbox/spawner, storage/detection/helpers, proxy/auth, routes/barrel, frontend, test coverage
**Plan:** `docs/superpowers/plans/2026-05-13-project-dev-server.md`
**Spec:** `docs/superpowers/specs/2026-05-13-project-dev-server-design.md`
**Tests run:** 99 across 18 files, 196 `expect()` calls, 0 failures (all passed under real bwrap where present)

---

## Headline

The architecture is sound and the core happy-path is well-tested under real bwrap. But there are real state-machine bugs that will show users wrong statuses, missing spec-required features, and the proxy needs hardening before iframes load real third-party code.

**Overall verdict: Solid foundation, not yet ship-ready.**

| Domain | Verdict |
|---|---|
| Sandbox / spawner / lifecycle | **Needs fixes** (state-machine bugs + spec gap) |
| Storage + helpers | **Needs fixes** (cascade delete, env corruption, drain mutation) |
| Proxy + auth + token | **Needs fixes before routes go live** (Location, HSTS, Secure cookie, WS ready) |
| Routes + barrel | **Approved w/ minor fixes** (status codes, DATA_DIR timing) |
| Frontend + store | **Approved w/ notes** (UX nits only) |
| Test coverage | **Significant gaps** (implemented features lack tests) |

---

## Bugs found (must fix before this lands)

| # | Issue | Severity | Where | Fix size |
|---|---|---|---|---|
| 1 | `markExited` overwrites `markCrashed("did-not-bind")` because SIGTERM-induced exit fires after the bind timeout — UI shows `exited` for a server that failed to bind | Critical | `runnerRegistry.ts:112-125` | 1-line guard in `markExited` |
| 2 | `markRunning` TOCTOU race: child can exit between bind-probe success and the `.then()` — runner stuck "running" while dead | Critical | `runnerRegistry.ts:105-110` | 1-line guard |
| 3 | Project DELETE doesn't cascade to runner store — orphaned rows in `runners.db` forever | Critical | `projects.ts:186` (call site) — `deleteAllForProject` already exists in store | 1 line in the project DELETE handler |
| 4 | `updateConfig` with `patch.env === undefined` writes NULL into `env_json` — silent data loss | Important | `runnerStore.ts:170` | `env: patch.env ?? existing.env` |
| 5 | `drain()` mutates `subs` array during iteration; unsubscribe-during-callback skips the next subscriber | Important | `logBuffer.ts:49` | `for (const s of [...subs])` |
| 6 | Stop-while-uptime-<10s misclassifies as `crashed` (SIGTERM exit 143 < 10s) | Important | `runnerRegistry.ts:117` | Add `stopping` flag or measure age from `runningAt` |
| 7 | `Location` header not rewritten on 3xx — iframe navigates directly to `127.0.0.1:5172`, bypassing proxy + CSP | Important | `previewProxy.ts` | Strip + rewrite Location |
| 8 | `Strict-Transport-Security` / `X-Frame-Options` not stripped from upstream — dev server can break bonobo origin | Important | `previewProxy.ts:6` (`STRIPPED_RESPONSE_HEADERS`) | Add to strip list |
| 9 | `Secure` cookie always set on `seal-cookie` — silently breaks local HTTP dev (browser refuses to set Secure cookies over http) | Important | `previewToken.ts:36` | Conditional on `NODE_ENV` or `X-Forwarded-Proto` |
| 10 | WS `ready` Promise never rejects on connection failure — callers hang forever | Important | `previewProxy.ts:80-87` | Reject on `error` before OPEN |

---

## Spec gaps (unimplemented features)

| # | Spec feature | Status |
|---|---|---|
| 11 | `systemd-run --user --scope` cgroup wrapping (MemoryHigh=4G, CPUQuota=400%, TasksMax=2048) | **Not implemented** — spawner builds bare `setsid bwrap`, no cgroup caps. Runaway dev server can OOM host. |
| 12 | OOM detection via cgroup v2 `memory.events` poll or exit-code-137 heuristic | **Not implemented** |
| 13 | Exit-127 log-tail scanner emitting `"Run \`bun install\`?"` / `"Run \`pip install -r requirements.txt\`?"` chip | **Not implemented** |
| 14 | Bearer header as 3rd preview-token carrier (spec lists it; only cookie + query implemented) | **Not implemented** |
| 15 | Bearer auth bypass predicate for `/preview/*` paths in `app.ts` | **Not implemented** — must be added before mounting routes, else preview always 401s |

---

## Coverage gaps (implemented but untested)

- `exit ≥10s → "exited"` happy-path branch (only the <10s crash path is tested)
- 429 concurrent-runner cap response (registry throws but route handler translation is not tested at the boundary)
- WS proxy error propagation (`inner.close → outer 1011`, `inner.error → outer 1011`)
- SSE subscriber abort cleanup (`req.signal.onabort → unsubscribe`)
- Detection rules:
  - `scripts.start (no dev)` (row 4 of detection table)
  - `npm run dev (no lockfile)` (row 3 of detection table)
- `bwrap ENOENT` failure path (no graceful "Sandbox unavailable" surface)
- Signal-actually-reaches-dev-server: existing test only checks status flip, not that SIGTERM was delivered through bwrap's PID namespace to the actual dev-server process
- `deleteAllForProject` cascade method (exists in store, untested)
- `unsubscribe-during-drain` race on log buffer

---

## Per-reviewer details

### 1. Sandbox / spawner / lifecycle

**Strengths**
- `setsid` signal chain is correct: `setsid` PID == bwrap PID == process group leader; `kill(-setsidPid, sig)` reaches the entire tree via PGID inheritance. `exec` in `bash -lc` removes the bash hop so signal delivery is unambiguous.
- `--die-with-parent` reliable: bwrap holds PID 1 in the unshared namespace; killing bwrap kernel-kills everything in the namespace.
- Process group uniqueness: kernel guarantees fresh PID per `setsid` invocation, so `kill(-pgid)` is surgically scoped to that runner's subtree.
- TCP-connect bind probe is the right design — avoids the PID-identity problem from `--unshare-pid` where lsof-based detection would be unreliable.
- `waitForStatus` terminal-state propagation correct: rejecting waiters on `exited`/`crashed` when target is `running` prevents hangs.

**Critical**
- **#1** `markExited` unconditionally overwrites `markCrashed` — `did-not-bind` status is always silently lost. Fix: `if (h.status === "crashed" || h.status === "exited") return;` at top of `markExited`.
- **#2** `markRunning` has no terminal-state guard — TOCTOU window between TCP probe success and `markRunning` call. If child exits in that microsecond, the handle gets stuck at `"running"` with a dead process.

**Important**
- **#11** `systemd-run --user --scope` cgroup wrapping absent. Builder comment says "caller layers systemd-run cgroup caps instead" but the spawner doesn't.
- `~/.bun`, `~/.npm`, `~/.cache/pip` rw-bound + sandbox runs as `uid=1000` → a malicious dep can overwrite host's `bun` binary. Spec acknowledges "single-user trust"; reviewer recommends explicit doc + considering `~/.bun/bin` ro sub-bind.

**Minor**
- **#6** `stopRunner` within 10s misclassifies as `crashed`.
- Fast-crash `errorReason` gets overwritten by `did-not-bind` at T=10s.
- Dead code in `waitForStatus` (unreachable branch).
- `shutdownAll`: 500ms SIGTERM grace short for Next.js/Vite cleanup; SIGKILL may corrupt cache.
- `registerProjectRunnerShutdown()` not called from `server/src/index.ts` (deferred).

**Verdict:** **Needs fixes.**

---

### 2. Storage + detection + helpers

**Strengths**
- ULID implementation verified: Crockford base32 alphabet (no I/L/O/U), 50-bit timestamp covers centuries, 80-bit random part ≈ 4×10⁻¹³ collision at 1M IDs.
- Flask regex `/from\s+flask\s+import/` correctly requires whitespace → `from flask_xyz import` doesn't match.
- `buildChildEnv` security model correct: allowlist excludes `BONOBO_*`/`AWS_*`/`GITHUB_TOKEN`; `config.env` can reintroduce by explicit user choice.
- `logBuffer` drop coalescing correct: drops are emitted directly (not via bounded queue), so the drop notification itself can't be dropped.
- `walkProjectCwd` absence is intentional and fine — direct-read of 5 known files covers all detection rules.

**Critical**
- **#3** Project DELETE in `routes/projects/projects.ts:186` never calls `deleteAllForProject`. Across-DB FK is impossible (`runners.db` is separate from `projects.db`); the store method exists but isn't invoked. Orphaned rows in `runners.db` accumulate forever.

**Important**
- **#4** `updateConfig` with `patch.env === undefined` corrupts the row: `JSON.stringify(undefined) === undefined` → SQLite binds NULL → silent destruction of env record. Guard: `env: patch.env ?? existing.env`.
- **#5** `drain()` iterates `subs` by reference during live mutation. `unsubscribe()` mid-callback shifts the array and skips the next subscriber for that flush cycle. Recovery: next flush. Fix: `for (const s of [...subs])`.
- Flask `Flask(` regex matches comments / string literals. Tolerable since it's a suggestion, not a persisted config — but worth tightening.

**Minor**
- ULID not strictly monotonic within the same millisecond (deviation from full ULID spec). Practical collision at 80 random bits is negligible.
- `drain()` resets `drops` counter even when the drop-notification callback throws → permanent loss. Move reset inside try.
- `framework TEXT` unconstrained in SQLite; cast to `RunConfig["framework"]` trusts the DB. Fine for a local tool.
- HOME env: `env.ts` copies host HOME; bwrap `--setenv HOME` overrides inside sandbox. No bug but spec prose is misleading.
- No test for `deleteAllForProject`.
- `portAllocator` multi-instance assumption (single bonobo process per host) undocumented.

**Verdict:** **Needs fixes.**

---

### 3. Proxy + auth + token

**Strengths**
- Token entropy: `randomBytes(32).toString("hex")` = 256-bit, brute-force infeasible.
- `timingSafeEqual` used correctly with explicit length pre-check.
- Cookie parsing splits on first `=` only — handles values containing `=` (e.g., base64).
- Cookie precedence (cookie > query) is right: more-privileged carrier wins on conflict.
- `previewToken` stripped from URL before forwarding upstream.
- `authorization` + `cookie` stripped from upstream request headers.
- `Set-Cookie` stripped from upstream response.
- CSP sandbox without `allow-same-origin` enforced server-side AND mirrored on `<iframe sandbox>` element.
- `redirect: "manual"` prevents silent following.

**Critical**
- **#15** Bearer auth bypass predicate not yet implemented. When routes get mounted, `/preview/*` iframe navigation will 401. Fix: add to `isPublicApiPath()`: `if (/^\/api\/projects\/[^/]+\/runners\/[^/]+\/preview(?:\/[^s]|$)/.test(path)) return true;`

**Important**
- **#7** `Location` header passes through on 3xx — raw `http://127.0.0.1:<port>/path` reaches the browser, iframe navigates directly, bypassing proxy + CSP for everything fetched afterward.
- **#8** `Strict-Transport-Security` / `X-Frame-Options` not stripped — a dev-server HSTS preload would lock the bonobo origin out of plain http; X-Frame-Options:DENY blocks the iframe entirely.
- **#10** WS `ready` Promise never rejects → caller hangs forever on connection failure.

**Minor**
- **#9** `Secure` cookie flag breaks local plain-HTTP dev. Browser silently refuses to set Secure cookie over http → `sealed` never flips true → iframe never loads.
- Cookie `Path` trailing slash means `/preview` (no slash) won't carry it; not currently an issue since wildcard route requires at least one char after `preview/`.
- No test asserting upstream sees a clean URL (`previewToken` query-strip is correct but unverified).
- `aria-disabled` on `<a>` doesn't actually disable click (pointer-events CSS does for mouse but not keyboard Enter).
- `proxyPreviewWs` throws synchronously on malformed URL — needs try/catch at call site.
- Spec mentions "bonobo-specific headers" in the strip list but no such headers exist in the codebase; orphaned spec reference.

**Verdict:** **Needs fixes before routes go live.**

---

### 4. Routes + barrel

**Strengths**
- Barrel exports clean, no circular deps.
- Idempotent `registerProjectRunnerShutdown` via `_shutdownRegistered` flag.
- Route registration order correct: `seal-cookie` POST before `preview/*` wildcard; `suggestions` before `/:cid`.
- `describe.skip` gate at the block level for bwrap-dependent tests — clean.
- SSE client teardown uses `reader.cancel()`.
- `stopRunner` no-ops on unknown rid; DELETE is correctly idempotent.
- `shutdownAll` SIGTERM-to-PG with 500ms grace then SIGKILL.

**Important**
- Shutdown handler is fire-and-forget (`void getRunnerRegistry().shutdownAll()`). If the runtime exits before the 500ms sleep, children get no SIGTERM at all — they rely on `--die-with-parent` SIGKILL only.
- `streamSSE` on Bun 1.3.10 doesn't auto-wire abort propagation — the route correctly does it manually via `c.req.raw.signal`. But `stream.writeSSE` errors in subscriber callbacks are swallowed; if client RSTs the connection abruptly, dead writes can accumulate briefly until the abort event propagates.
- `DATA_DIR` captured at module-import time → can't be overridden by tests setting `BONOBO_DATA_DIR` in `beforeAll`. Move into `getRunnerStore()` body.

**Minor**
- `POST /runners` returns 500 for "No free preview port" — should be 429 or 503 (same semantic class as `cap reached`).
- `DELETE /run-configs/:cid` skips project existence check (intentional idempotency, but inconsistent with other routes that 404 on unknown project).
- Tests never explicitly clean up created projects (temp dirs OS-managed; in-memory project store per-process).
- SSE subscriber async callback's returned Promise is silently dropped — type mismatch with `LogSubscriber: (ev) => void`.

**Verdict:** **Approved with minor fixes recommended.**

---

### 5. Frontend + store

**Strengths**
- `runnersStore` immutability correct throughout; early-return-existing-state pattern avoids spurious re-renders.
- No persist middleware — runners regenerated from server on mount, correct per spec.
- All `@bonobo/ui` imports verified against v1.6.0 types — no build-time breaks expected.
- SSE frame parsing: Hono uses LF (not CRLF), `buf.indexOf("\n\n")` is correct.
- `seal-cookie` race handling: `cancelled` flag + `.catch(() => setSealed(false))` is safe on unmount.
- 9999-line cap + `AbortController` teardown.

**Important**
- Autoscroll always yanks to bottom — fights the user when they scroll up to read history. Standard fix: only autoscroll when already near bottom.
- Per-line `setState` on fast log spew → React reconciliation pressure (hundreds/sec for fast builds). Acceptable for v1 but flag.
- `setAllForProject` reload race: if user clicks Start while `reload()` is in flight, the server's snapshot may not yet include the new runner → store wipes it. Fix: optimistic upsert before await.

**Minor**
- Delete button visibility logic doesn't disclose why Delete is hidden when a runner is live (no tooltip).
- ANSI strip is SGR-only — cursor movement / OSC sequences from `npm install` progress bars leak as raw escape codes.
- "Open in new tab" `<a>` with `aria-disabled` is keyboard-clickable (Enter → navigates to `#`).
- `key={i}` on log lines means React re-keys on slice at the 9999 cap.

**Verdict:** **Approved with notes.**

---

### 6. Test quality + spec coverage

**Strengths**
- 99 tests, 196 assertions, 0 failures. Real `Bun.serve` upstreams in proxy tests, real bwrap in spawner tests — true integration, not mocking.
- `detectRunConfig` covers 7 detection rules with specific value assertions.
- `logBuffer` slow-subscriber/overflow test actually exercises queue-full + coalesced drop event.
- `buildChildEnv` exclusion checks specific (`BONOBO_*`, `AWS_*`, `GITHUB_TOKEN`).
- `previewToken` covers cookie/query/wrong/missing/length-mismatch.
- `previewProxy.http` checks all required strips (auth out, Set-Cookie, upstream CSP) and replacements (sandbox CSP).
- Route tests hit Hono routing end-to-end (not unit-mocked).

**Coverage gaps (criticality-ordered)**

1. `exit ≥10s → "exited"` branch — implemented, untested
2. 429 concurrent-runner cap response — implemented, untested
3. Port exhaustion error message → HTTP status — implemented, untested
4. `scripts.start (no dev)` detection rule — implemented, untested
5. `npm run dev` (no lockfile) detection rule — implemented, untested
6. OOM detection — **NOT IMPLEMENTED**, no test
7. Exit-127 log-tail scanner — **NOT IMPLEMENTED**, no test
8. `bwrap ENOENT` graceful failure — implementation missing, no test
9. WS proxy error case (`inner.close → 1011`) — implemented, untested
10. Bearer header as 3rd token carrier — **NOT IMPLEMENTED**, no test
11. SSE subscriber `req.signal.onabort` cleanup — implemented, untested
12. `frontendAuthHygiene` SSE allowlist — spec-mandated, deferred (correct)
13. Process-exit hygiene assertion is weak — only checks function exists, not that `process.on` was called
14. `runnersStore` SSE lifecycle (subscribe-on-mount, close-on-unmount) — entirely untested
15. Signal propagation: test asserts status flip but not that SIGTERM actually reached the dev-server process through bwrap PID namespace

**Flaky risk**
- `runnerSpawner.test.ts` crash test: 200ms real sleep to confirm no auto-restart. CI-stable in practice.
- `projectRunnerRunners.test.ts waitForStatus`: 200ms poll, 12s ceiling. Generous, stable.
- `previewProxyWs.test.ts`: 2000ms `setTimeout` race-guard. Fast on loopback.
- `bindProbe.test.ts`: probes port 1, relies on it being unbound within 200ms.

**Mocking smells**
- None significant. Suite uses real in-process objects throughout.
- `index.test.ts` barrel test is mostly coverage theater (typeof checks).

**Verdict:** **Significant gaps need closing.** Items 6-7 (OOM, exit-127 scanner) are spec features with zero implementation. Items 1, 9, 11 are implemented features with no behavioral verification.

---

## Recommended fix order

### Phase 1: state-machine bugs (1 commit, ~30 min)
- #1 + #2: guard transitions in `runnerRegistry.markExited` and `markRunning`
- #6: track `stopping` flag to avoid SIGTERM-mid-startup misclassification
- Add tests for `exit ≥10s → "exited"`, `stop-then-exited-not-crashed`

### Phase 2: storage cleanup (1 commit, ~20 min)
- #3: wire `deleteAllForProject` into project DELETE handler
- #4: guard `updateConfig` against `patch.env === undefined`
- #5: snapshot `subs` array in `drain()` before iterating
- Add tests for `deleteAllForProject` cascade and unsubscribe-during-drain

### Phase 3: proxy hardening (1 commit, ~45 min)
- #7: strip + rewrite `Location` header on 3xx
- #8: extend `STRIPPED_RESPONSE_HEADERS` with `strict-transport-security`, `x-frame-options`
- #9: conditional `Secure` flag in `sealCookieHeader`
- #10: reject `ready` Promise on early error/close
- Add tests for all four

### Phase 4: spec gaps (separate planning)
Each warrants its own design + task breakdown:
- #11: systemd-run cgroup wrapping
- #12: OOM detection (cgroup v2 memory.events + v1 fallback)
- #13: Exit-127 log-tail scanner with framework-aware chips
- #14: Bearer header as 3rd preview-token carrier
- #15: Bearer bypass predicate in `app.ts` (when routes are mounted)

### Phase 5: coverage closure (1 commit)
Add the 11 missing tests from the coverage section above. Mostly assertion additions to existing test files; ~1-2h.

---

## What's already good

- 99 tests passing, no flakiness observed in this run
- Real-bwrap integration tests prove the spawner works end-to-end
- Service modules are properly decomposed, each with one clear responsibility
- Frontend store + components compile-ready (verified against `@bonobo/ui` v1.6.0 type declarations)
- Working-tree hygiene preserved across all 18 commits — zero accidental WIP-file modifications
- Spec/plan/code traceability is complete — every spec section maps to commits

The subsystem is in good architectural shape. The fixes above are surgical, not structural.
