# SmolVM run_code backend — Phase E observation log

> **Purpose:** Track real-world behaviour of the SmolVM-backed `run_code` tool during the Phase E observation window so the keep-or-revert decision (per the [migration plan](../archive/superpowers/plans/2026-04-24-smolvm-run-code-migration.md) Task 18) is grounded in observation, not vibes.
>
> **Window:** opens **2026-04-25** (day after Phase D merged, PR #22). Targets a minimum of **two weeks** of real use as default, then runs the six-point decision checklist below.
>
> **How to use:** add a dated entry under "Observations" for anything notable — failures vs bwrap, latency feel, image-build friction, SmolVM upstream activity. Keep entries small. At end of window, fill in the "Decision checklist" and commit the verdict.

---

## Status board

| Item | Value |
|---|---|
| Phase D merged | 2026-04-24 (PR #22, commit `8a664d1`) |
| Default backend | `smolvm` when probe passes; `bwrap` fallback otherwise |
| SmolVM version pinned | `v0.5.20` (released 2026-04-23) |
| Observation start | 2026-04-25 |
| Earliest decision date | 2026-05-09 |
| Revert escape hatch | `SANDBOX_BACKEND=bwrap` env or `limits.json.sandboxBackend` |

---

## Observations

### 2026-04-25 — Day 0 baseline

Carried over from Phase A smoke + Phase C tests:

| Scenario | Time |
|---|---|
| `smolvm --version` | <50 ms |
| Alpine `echo` cold (first pull) | ~2.0 s |
| Alpine `echo` warm | ~0.5 s |
| `python:3.12-alpine` first pull | ~14 s |
| `python:3.12-alpine` warm + script via volume | ~0.85 s |
| `bash:latest` warm | ~0.25 s |
| `oven/bun:alpine` warm (js or ts) | ~0.7 s |
| `--timeout` kill on `sleep 30` | ~2.2 s, exit 124, stderr `container timed out after 2000ms` |

No production failures yet — window just opened.

<!--
### YYYY-MM-DD — short headline
What happened. What backend got used (`backend_used` in result JSON tells you).
Whether bwrap fallback fired (`backend_fallback_reason` field). Latency feel.
Anything surprising about image cache, network, mount semantics, sensitive
files, output size, concurrency.
-->

---

## Decision checklist (run at end of window)

From the [migration plan](../archive/superpowers/plans/2026-04-24-smolvm-run-code-migration.md) Task 18. Six yes/no questions; **all six "yes" → keep**, **four or five → judgement call (document why)**, **three or fewer → revert**.

- [ ] Any correctness regression on real workloads? (failures that bwrap would have handled)
- [ ] Cold latency ≤ 2× bwrap for our 4 languages? (`bun run bench:sandbox`)
- [ ] Memory footprint at 3 concurrent sandboxes ≤ 500 MB total resident?
- [ ] No SmolVM upstream red flags (unmaintained, security CVE without patch, project forked)?
- [ ] No fallbacks fired in production logs (`grep sandbox-backend-fallback server logs`)?
- [ ] Image rebuild cycle (Smolfile change → new image) < 2 minutes?

### Verdict (TBD — fill in at decision time)

> _Pending observation window completion._

### Action taken

> _Pending verdict._

---

## What to watch specifically

These are areas where Phase A-C testing surfaced concerns or known divergences, in order of risk:

1. **Sensitive-file masking divergence** (medium risk) — bwrap masks `.env` / `.auth-token` / `credentials.json` in cwd via per-file `/dev/null` overlays. SmolVM's virtiofs only mounts directories, so when SmolVM mode mounts cwd ro, those files are readable inside the guest. Mitigations: no outbound network by default, single-user system, user-visible chat stream where any leak would surface. Watch for: any model behaviour that surfaces secret values from cwd.

2. **SmolVM upstream stability** (medium risk) — version 0.5.20 was released 2026-04-23, two days before this window opens. Project is < 2 weeks public. Watch for: upstream releases (especially security patches), CVEs, project-fork events, abandonment signals.

3. **Cold-start latency** (low risk) — current cold ~200 ms vs bwrap ~50 ms. Watch for: any UX feel that the wait is annoying. If yes, the pre-warmed pool (Phase F candidate, deferred) becomes the priority.

4. **Image cache eviction** (low risk) — OCI images cached in `~/.local/share/smolvm/images` (or wherever smolvm stores them). Watch for: unexpected re-pulls indicating cache eviction or volume issues.

5. **Memory flag semantics** (low risk) — bwrap's `MemoryMax` (cgroup hard cap) vs SmolVM's `--mem` (guest VM memory ceiling). Different OOM behaviour. Watch for: any OOMs behaving unexpectedly.

6. **Cross-backend stdout parity** (low risk) — verified equal at hello-world. Watch for: subtle differences in trailing newlines, encoding, or process exit semantics under load.

---

## Related artifacts

- Plan: `docs/archive/superpowers/plans/2026-04-24-smolvm-run-code-migration.md`
- Operator docs: `docs/reference/sandbox-smolvm.md`
- Research: `docs/research/microbsd-alternatives.md`
- Phase D PR: #22 (merged `8a664d1`)
- Backend code: `server/src/services/sandbox/{sandboxBackend,bwrapBackend,smolvmBackend,dispatcher,probe,sandboxImages,pidTracker}.ts`
- Tests: `server/src/__tests__/services/sandbox/`, `server/src/__tests__/integration/sandboxBackendParity.test.ts`
