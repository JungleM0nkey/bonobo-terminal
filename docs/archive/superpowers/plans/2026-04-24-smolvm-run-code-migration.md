# Phase 2 — SmolVM backend for `run_code` (full migration, with revert-path)

> **Status (2026-04-25):** Phases A–D shipped via [PR #22](http://192.168.20.2:3032/m0nkey/bonobo-terminal/pulls/22) (merge commit `8a664d1`). Phase E observation window is **OPEN** — see [`docs/sandbox-smolvm-observations.md`](../../sandbox-smolvm-observations.md) for the live log + decision checklist. Earliest decision date: **2026-05-09**. Implementation deviations from this plan are noted inline below in **(reality)** callouts.

> **For agentic workers:** REQUIRED SUB-SKILL: `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans`. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Replace `bwrap` with **SmolVM** as the default backend for the `run_code` tool. Keep `bwrap` available as a transparent fallback for hosts where SmolVM isn't installed or its probe fails. Ship, use in real work for a defined observation window, then either finalise SmolVM (and retire the `bwrap` backend from `run_code`) or revert cleanly.

**Origin:** `claudedocs/research_microbsd-alternatives_2026-04-24.md` §5 recommendation #2 (pilot SmolVM for `run_code`), §6 deep-dive, §4 decision tree. User directive 2026-04-24: *"full migration to see if its any good."*

**Architecture:** Extract a `SandboxBackend` interface from the current `runCode.ts`. The existing bwrap-specific argv + spawn logic moves to a `BwrapBackend`; a new `SmolVmBackend` satisfies the same interface. `runCode.ts` keeps the concurrency gate, orphan PID tracking, timeout kill, output-copy, and stale-sweep logic — those are backend-agnostic. A startup probe (`services/sandbox/probe.ts`) decides the default: SmolVM when its binary + image are present, bwrap otherwise. `SANDBOX_BACKEND=auto|bwrap|smolvm` env var overrides. `exec_*` tools are **not** touched — microVM-level isolation breaks host-path identity and was explicitly excluded in the research doc's §4.

**Tech Stack:** Bun, TypeScript, `smolvm` CLI (pinned version, installed outside the repo via `scripts/install-smolvm.sh`), libkrun (Linux x86_64). `bun:test` for unit + integration. Alpine-based sandbox image baked with python3, bun, bash.

**Spec source:** This roadmap is itself the spec.

---

## File Structure

**New files:**
- `server/src/services/sandbox/sandboxBackend.ts` — `SandboxBackend` interface + shared result type.
- `server/src/services/sandbox/bwrapBackend.ts` — implementation; houses everything currently in `runCode.ts` lines 220–267 plus the argv-build/spawn logic.
- `server/src/services/sandbox/smolvmBackend.ts` — implementation; translates the interface's mount/input/output spec into `smolvm run` invocation.
- `server/src/services/sandbox/probe.ts` — `probeSandboxBackends()` returns `{ smolvm: boolean, bwrap: boolean }` and caches. Picks default per env override or probe result.
- `server/assets/sandbox/Smolfile` — image build spec (Alpine base + python3 + bun + bash).
- `server/assets/sandbox/README.md` — how the image is built and reproduced.
- `scripts/install-smolvm.sh` — idempotent; installs a pinned `smolvm` binary + checksum-verifies, to `~/.local/bin`.
- `scripts/build-sandbox-image.sh` — invokes `smolvm image build -f server/assets/sandbox/Smolfile -o $SANDBOX_IMAGE_PATH`.
- `docs/sandbox-smolvm.md` — operator docs: install, image build, env vars, how to force bwrap fallback.
- `server/src/__tests__/services/sandbox/smolvmBackend.test.ts` — probe-gated (skip when `smolvm` or image unavailable); mirrors the existing `run_code` test cases.
- `server/src/__tests__/services/sandbox/probe.test.ts` — auto/override selection matrix.
- `server/src/__tests__/integration/runCode.backend.test.ts` — exercises both backends through the tool surface with `SANDBOX_BACKEND=bwrap` and `=smolvm`. Compares stdout parity on a fixed 4-case suite (one per language).
- `server/bench/sandbox-latency.ts` — `bun run bench:sandbox` — measures cold + warm latency for both backends, 10 samples each. Used at Phase E decision gate.

**Modified files:**
- `server/src/tools/core/runCode.ts` — remove inline `buildBwrapArgs` + `Bun.spawn([...systemdPrefix, "bwrap", …])`. Replace with `const backend = await pickBackend(); const result = await backend.execute({…});`. The concurrency gate, PID tracking, scratch-copy, timeout kill, stale-sweep stay here untouched. ~60 LOC delta.
- `server/src/config/sandboxPolicy.ts` — this is bwrap-specific; keeps its `buildBwrapArgs`, `buildSystemdRunPrefix`, `probeBwrap`. `BwrapBackend` imports from here. No structural change.
- `server/data/limits.json` + schema — add optional `sandbox_backend: "auto" | "bwrap" | "smolvm"` field (default `"auto"`). Env var `SANDBOX_BACKEND` overrides. Documented precedence: env > JSON > auto.
- `server/.env.example` — add `SANDBOX_BACKEND`, `SMOLVM_BIN` (default `smolvm` in PATH), `SANDBOX_IMAGE_PATH` (default `~/.local/share/bonobo/sandbox.img`).
- `CLAUDE.md` — new subsection under *Tool safety guardrails*: "run_code sandbox backend (auto-detected)". Also update *Tools Directory* and add a *Sandbox backends* entry to the services section.
- `CHANGELOG.md` — entry under next version: `run_code can now run inside SmolVM microVMs when available (default on Linux hosts with smolvm installed); bwrap remains the fallback.`
- `package.json` (root) — add scripts: `sandbox:install-smolvm`, `sandbox:build-image`, `bench:sandbox`.

**Deleted files:** none. `bwrap` backend stays until Phase E decides otherwise.

**Out of scope:**
- `exec_command` / `exec_script` / `projects` script runner migration. MicroVM breaks host-path identity (`git status` and tools that resolve real paths would break); research §4 and Phase 1's own scope exclude this.
- Pre-warmed VM pool (the `~50 ms` warm-path number). Only build if Phase E measurements show cold (~200 ms) is UX-painful. Keeping it out keeps the diff small and the revert path cheap.
- CI-built sandbox image artefact in Gitea releases. Phase F (post-pilot) if the pilot sticks.
- macOS host support. SmolVM *does* support macOS via Hypervisor.framework, but bonobo-terminal only runs on Linux dev hosts today; revisit if a mac user appears.
- Multi-arch sandbox images. x86_64 Linux only.
- Sub-tool (`write_file` / `read_file`) migration. Different threat shape.

---

## Sequencing

Five phases.

- **Phase A** — feasibility: install `smolvm`, build the image, smoke-test one language.
- **Phase B** — backend abstraction: extract interface, `bwrap` stays default. Zero behaviour change.
- **Phase C** — implement `SmolVmBackend`. Still default `bwrap`.
- **Phase D** — flip default; wire transparent fallback + env override.
- **Phase E** — observe in real use for a window; decide keep-or-revert.

Each phase ends with commits so the branch is bisectable. Phases B and D are individually shippable even if the pilot is abandoned later.

---

## Phase A — Feasibility and setup (~1 day)

### Task 1 — Install `smolvm` binary on the dev host

- [ ] Pick a pinned SmolVM release tag (e.g. `v0.1.0-<sha>` from `github.com/smol-machines/smolvm/releases`). Record in `scripts/install-smolvm.sh`.
- [ ] Write `scripts/install-smolvm.sh`: `curl -fL <release-url> -o ~/.local/bin/smolvm && chmod +x ~/.local/bin/smolvm`. Verify SHA256 against a committed checksum.
- [ ] Verify `smolvm --version` works.
- [ ] Document the installation in `docs/sandbox-smolvm.md` with the exact URL + pinned version.
- [ ] **Commit:** `chore(sandbox): add smolvm installer script with pinned version`.

### Task 2 — Build a minimal sandbox image

- [ ] Write `server/assets/sandbox/Smolfile`: Alpine base (~5 MB), install `python3` + `bash` (apk), copy the host's Bun binary (bonobo pins Bun; reusing avoids version drift).
- [ ] Write `scripts/build-sandbox-image.sh` → `smolvm image build -f server/assets/sandbox/Smolfile -o $SANDBOX_IMAGE_PATH`.
- [ ] Verify image size <100 MB.
- [ ] Smoke-test: `smolvm run --image $SANDBOX_IMAGE_PATH -- python3 -c "print('hi')"` returns `hi\n` exit 0.
- [ ] Smoke-test: `bun -e "console.log('hi')"`, `bash -c "echo hi"`.
- [ ] Smoke-test: confirm networking flag (`--net=none`) works as expected — a `python3 -c "import urllib.request; urllib.request.urlopen('http://example.com')"` fails cleanly.
- [ ] **Commit:** `feat(sandbox): Smolfile + image build script for run_code`.

### Task 3 — Unified probe

- [ ] Add `server/src/services/sandbox/probe.ts`:
  - `probeSandboxBackends(): Promise<{ smolvm: boolean; bwrap: boolean }>` — calls `probeBwrap()` (existing) and a new `probeSmolvm()` that runs `smolvm --version` + checks `$SANDBOX_IMAGE_PATH` exists. Cached.
  - `pickBackend(): Promise<"smolvm" | "bwrap" | null>` — respects `SANDBOX_BACKEND` env override; `auto` picks smolvm when probe OK, else bwrap; returns `null` when neither is available (caller errors).
- [ ] Log probe results at startup once (re-use existing log pattern from `sandboxPolicy.ts`).
- [ ] Unit test `probe.test.ts`: env=auto+both-ok → smolvm; env=auto+smolvm-fail → bwrap; env=bwrap+smolvm-ok → bwrap (override respected); env=smolvm+smolvm-fail → `null` (don't silently fall back when caller demanded smolvm).
- [ ] **Commit:** `feat(sandbox): unified probe with env override (auto|bwrap|smolvm)`.

---

## Phase B — Backend abstraction (no runtime behaviour change)

### Task 4 — Define `SandboxBackend` interface

- [ ] Create `server/src/services/sandbox/sandboxBackend.ts`:
  ```ts
  export interface SandboxExecOpts {
    language: Language;
    scriptPath: string;         // host path to the user script
    scratchDir: string;         // host path; bound rw into guest /output
    inputs: string[];           // host paths; bound ro into guest /input/<basename>
    cwd: string;                // project cwd; bound ro into guest /workspace
    memoryLimitMb: number;
    timeoutMs: number;
    env?: Record<string, string>;
    onProgress?: (msg: string) => void;
  }
  export interface SandboxExecResult {
    stdout: string;
    stderr: string;
    exitCode: number;
    timedOut: boolean;
    pid?: number;               // for orphan tracking; optional for backends that don't expose it
  }
  export interface SandboxBackend {
    name: "bwrap" | "smolvm";
    execute(opts: SandboxExecOpts): Promise<SandboxExecResult>;
  }
  ```
- [ ] **Commit:** `feat(sandbox): SandboxBackend interface`.

### Task 5 — Extract `BwrapBackend`

- [ ] Create `server/src/services/sandbox/bwrapBackend.ts` implementing `SandboxBackend` with `name: "bwrap"`.
- [ ] Move the argv-build + `Bun.spawn` block (currently `runCode.ts:220–267`) into `BwrapBackend.execute()`. The kill timer moves too (it's bwrap-specific via SIGKILL on the parent). PID surfaces through the `result.pid` so `runCode.ts` can still track it for orphan cleanup.
- [ ] **Invariant:** `BwrapBackend.execute` does NOT handle concurrency gating, output copy, stale sweep, tmpdir creation — all of those stay in `runCode.ts`. Backend is *just* "run this script with these inputs and return the outputs."
- [ ] **Commit:** `refactor(sandbox): extract BwrapBackend from runCode.ts`.

### Task 6 — `runCode.ts` uses backend selector

- [ ] Replace the inline bwrap block with:
  ```ts
  const backend = await pickBackend();
  if (!backend) return "Error: no sandbox backend available (neither smolvm nor bwrap).";
  const result = await backendFor(backend).execute({ ... });
  ```
- [ ] Keep default in Phase B as `"bwrap"` (hardcode the selector to ignore smolvm until Phase D). This makes the B→C→D transition a single-line flip.
- [ ] **Commit:** `refactor(run_code): route through SandboxBackend interface (bwrap only)`.

### Task 7 — Verify no regression

- [ ] `cd server && bun run typecheck` clean.
- [ ] `cd server && bun test` — every existing `run_code` test passes unchanged. Zero-regression baseline captured (test count + pass count logged in the commit message).
- [ ] Manual smoke: `bun run dev`, send a chat invoking `run_code` with a python script that reads an input and writes an output. Confirm same behaviour as before.
- [ ] **Commit:** `test(sandbox): verify Phase B zero-regression baseline`.

---

## Phase C — Implement `SmolVmBackend`

### Task 8 — `SmolVmBackend.execute`

- [ ] Create `server/src/services/sandbox/smolvmBackend.ts` implementing `SandboxBackend` with `name: "smolvm"`.
- [ ] Argv shape (sketch — refine against actual SmolVM flag names when the binary is installed):
  ```
  smolvm run
    --image $SANDBOX_IMAGE_PATH
    --memory ${memoryLimitMb}M
    --net none
    --rm
    --ro-mount ${scriptPath}:/sandbox/script.<ext>
    --rw-mount ${scratchDir}:/output
    --ro-mount ${cwd}:/workspace   # when no inputs (matches bwrap CWD fallback)
    --ro-mount ${input}:/input/<basename>   # per input, with duplicate-basename suffixing matching bwrap
    --workdir /workspace (or /sandbox when inputs given)
    --env PATH=/usr/bin:/bin HOME=/tmp LANG=C.UTF-8 USER=nobody
    --
    <interp-in-guest> /sandbox/script.<ext>
  ```
- [ ] Interpreter path inside the guest is different from host. Hardcode (or constant) the guest paths: `/usr/bin/python3`, `/usr/local/bin/bun`, `/bin/bash`. The host `resolveInterpreters()` only applies to the bwrap path now.
- [ ] The sensitive-path masking that bwrap does (`.env`, `.auth-token`, etc. in CWD) is inherited naturally — the image has no host credentials to begin with. Document this: SmolVM's isolation is structural, bwrap's is configurational.
- [ ] **Commit:** `feat(sandbox): SmolVmBackend implementation`.

### Task 9 — stdin/stdout/stderr plumbing

- [ ] Use `Bun.spawn` + `stdout: "pipe", stderr: "pipe"` same as bwrap. Consume both streams concurrently (existing pattern).
- [ ] Exit code from `proc.exited`.
- [ ] Timeout via parent-side `setTimeout(…, timeoutMs) → proc.kill("SIGKILL")`. SmolVM is a subprocess; killing the host subprocess tears the guest down.
- [ ] **Commit:** `feat(sandbox): stdin/stdout/timeout plumbing for SmolVmBackend`.

### Task 10 — Tests for `SmolVmBackend`

- [ ] `server/src/__tests__/services/sandbox/smolvmBackend.test.ts`:
  - `test.skipIf(!smolvmAvailable)` wrapper via a beforeAll probe.
  - Cases (one per language, mirrors bwrap tests):
    - `python`: `print('hi')` → stdout `hi\n`, exit 0.
    - `bash`: `echo hi` → stdout `hi\n`, exit 0.
    - `javascript`: `console.log('hi')` via bun → stdout `hi\n`, exit 0.
    - `typescript`: `const x: string = 'hi'; console.log(x);` via bun → stdout `hi\n`, exit 0.
  - Mount cases:
    - Input ro-mount: mount a file with `secret=hi`, script reads it and prints — matches.
    - Output rw-mount: script writes `/output/x.txt`; post-run, file exists in scratchDir.
    - CWD fallback: no inputs, script does `os.listdir('/workspace')` — non-empty.
  - Network: with `--net none`, `urllib.request.urlopen('http://example.com')` fails (connection refused or DNS error; don't over-specify the error text).
  - Timeout: `python3 -c "import time; time.sleep(30)"` with `timeoutMs: 2000` → returns with `timedOut: true`, stderr contains timeout marker.
- [ ] **Commit:** `test(sandbox): SmolVmBackend coverage (probe-gated)`.

### Task 11 — Side-by-side parity smoke

- [ ] `server/src/__tests__/integration/runCode.backend.test.ts`:
  - For each of the 4 languages, run the same tiny `hello` script through both backends (by setting `SANDBOX_BACKEND=bwrap` then `=smolvm`).
  - Assert `exitCode` matches, `stdout` matches exactly. stderr only asserts empty (not exact — error message formats differ).
  - Skipped when `smolvm` unavailable; clearly logged.
- [ ] **Commit:** `test(sandbox): cross-backend parity smoke`.

---

## Phase D — Switch default; wire fallback + env override

### Task 12 — Flip default to SmolVM

- [ ] Remove the Phase-B hardcode in `pickBackend()`; let it honour the actual probe result.
- [ ] Default on probe-pass: `smolvm`. Fallback: `bwrap`. No-backend: return `null` (caller errors with a clear message).
- [ ] Log the selection once per probe with structured fields: `{event: "sandbox-backend-selected", backend: "smolvm" | "bwrap", reason: "auto" | "env-override" | "fallback:<why>"}`.
- [ ] **Commit:** `feat(sandbox): default run_code to SmolVM when available`.

### Task 13 — Transparent runtime fallback

- [ ] When `SmolVmBackend.execute` throws with a recognised "smolvm binary missing at runtime" or "image corrupt" error (distinguish from a *legitimate* non-zero exit code from user code — user errors must NOT trigger fallback), log a structured `sandbox-backend-fallback` line and re-execute through `BwrapBackend`.
- [ ] If bwrap also fails, surface the original smolvm error and the bwrap error to the caller.
- [ ] Unit-test this path by stubbing `SmolVmBackend.execute` to throw a known setup-error.
- [ ] **Commit:** `feat(sandbox): transparent fallback to bwrap on SmolVM setup errors`.

### Task 14 — Env + JSON override plumbing

- [ ] Wire `process.env.SANDBOX_BACKEND` through `pickBackend()`.
- [ ] Wire `limits.json.sandbox_backend` through `config/limits.ts` → env loader → `pickBackend()`. Env wins.
- [ ] Document the precedence in `docs/sandbox-smolvm.md` and `server/.env.example`.
- [ ] **Commit:** `feat(sandbox): SANDBOX_BACKEND env + limits.json override`.

### Task 15 — Operator docs + CLAUDE.md + CHANGELOG

- [ ] Write `docs/sandbox-smolvm.md`: install, image build, env vars, forcing bwrap fallback (`SANDBOX_BACKEND=bwrap`), known limits, how to revert.
- [ ] Update `CLAUDE.md`:
  - *Tool safety guardrails* — new bullet: "run_code: default backend is SmolVM (Linux microVM, libkrun) when installed; falls back transparently to bwrap when SmolVM is unavailable. `SANDBOX_BACKEND` env or `limits.json.sandbox_backend` pin a specific backend. See `docs/sandbox-smolvm.md`."
  - *Tools Directory → core/* — note `runCode.ts` dispatches to `services/sandbox/{bwrap,smolvm}Backend.ts`.
  - *External Services* — add SmolVM entry (localhost, user-level, no port, pinned release version).
- [ ] `CHANGELOG.md` — next unreleased entry.
- [ ] **Commit:** `docs(sandbox): operator guide + CLAUDE.md + CHANGELOG for SmolVM backend`.

---

## Phase E — Observation + decision gate

### Task 16 — Instrumentation

- [ ] Add a `backend` tag to every `run_code` log line (`log.info({backend, language, exitCode, duration, …}, …)`).
- [ ] `server/bench/sandbox-latency.ts`: measures cold-start (first invocation after cold host boot — run via a fresh `smolvm` subprocess each time; bwrap already does fresh spawns per call), average of 10 samples per backend per language. Output a markdown table. Run via `bun run bench:sandbox`.
- [ ] **Commit:** `chore(sandbox): latency bench + backend log tag`.

### Task 17 — Observation window

- [ ] Use bonobo-terminal for real work for **at least 2 weeks** with SmolVM as default. Note failures in a running log at `docs/sandbox-smolvm-observations.md` (created by this task).
- [ ] Record: (a) anything that worked on bwrap but failed on smolvm, (b) latency feel (cold-path UX), (c) memory footprint at 3 concurrent (observe via `htop` / `systemd-cgtop`), (d) any SmolVM upstream releases / CVEs / incidents, (e) image rebuild friction.

### Task 18 — Decision checklist

At end of window, run through this explicitly:

- [ ] Any correctness regression on real workloads? (failures that bwrap would have handled)
- [ ] Cold latency ≤ 2× bwrap for our 4 languages? (`bun run bench:sandbox`)
- [ ] Memory footprint at 3 concurrent sandboxes ≤ 500 MB total resident?
- [ ] No SmolVM upstream red flags (unmaintained, security CVE without patch, project forked)?
- [ ] No fallbacks fired in production logs (i.e. SmolVM didn't transparently fail under us)?
- [ ] Image rebuild cycle (Smolfile change → new image) < 2 minutes?

**All six yes → keep.** Four or five yes → decide per judgement, document reasoning. Three or fewer → revert.

### Task 19 — Decision commit

- [ ] **Keep path:** update `CLAUDE.md` to list SmolVM as the primary backend; mark bwrap as "fallback only (retained for host-level emergencies)". No backend removed — the dual-backend is a small liability and a big safety net. Document this is a conscious choice.
- [ ] **Revert path:** `git revert` the Phase D flip commit (one commit), leaving Phases A–C in place as dormant code. OR delete the SmolVM backend entirely if the pilot exposed a structural unfit. Document the revert reasoning in `docs/sandbox-smolvm-observations.md` and `CHANGELOG.md`.
- [ ] **Commit:** `docs(sandbox): Phase E decision — <keep|revert>`.

---

## Verification

- [ ] `cd server && bun test` green at every phase boundary (A, B, C, D, E).
- [ ] `cd server && bun run typecheck` clean.
- [ ] `bun run bench:sandbox` produces a clean markdown table for both backends.
- [ ] Manual smoke after Phase D: default backend is `smolvm` per startup log line; setting `SANDBOX_BACKEND=bwrap` switches back cleanly.
- [ ] Manual fail-over smoke: rename the smolvm binary out of `$PATH` while server is running, next `run_code` invocation logs `sandbox-backend-fallback` and succeeds under bwrap.

---

## Risks and mitigations

1. **Risk: SmolVM is 2 weeks old at the start of implementation; edge cases inevitable.** Mitigation: dual-backend with transparent fallback, pinned release, easy revert of one commit in Phase E. The pilot is structured precisely to surface these edges in a safe container.
2. **Risk: image build cycle becomes a dev friction drag.** Mitigation: `bun run sandbox:build-image` one-shot, target <2 min. If it balloons, that's a Phase E revert signal.
3. **Risk: subtle behavioural differences between bwrap and SmolVM sandbox semantics surface as "works in dev, fails in CI" or vice versa.** Mitigation: `runCode.backend.test.ts` parity smoke tests exercised on both backends for every language; stdout/exit assertions force early detection.
4. **Risk: SmolVM abandoned or acquired + broken in a way that forces fast revert.** Mitigation: pinned release version; bwrap remains functional and probe-selectable via `SANDBOX_BACKEND=bwrap`. Revert path is `git revert` on the Phase D flip — single commit, immediate.
5. **Risk: interpreter path mismatch between the image's guest (Alpine) and our host-side Language → interpreter map.** Mitigation: hardcode guest-side interpreter paths as constants in `smolvmBackend.ts`; the host-side `resolveInterpreters()` only applies to `bwrapBackend`. Covered by Task 8.
6. **Risk: SmolVM memory flag semantics differ from `systemd-run MemoryMax` (hard kill vs soft reclaim).** Mitigation: document actual behaviour after first Phase E run; adjust defaults if the semantic shift affects real workloads.
7. **Risk: the decision at Phase E becomes "it mostly works, we're not sure."** Mitigation: the six-point checklist is the answer. Document *why* ambiguous items swing the call. Avoid open-ended "maybe" decisions.

---

## What this does NOT do

- Does not touch `exec_command`, `exec_script`, `exec_tool_chain`, `projects` script runner, `youtubeDispatch`, `deviantartDispatch`, or `mcpToolDispatch`. MicroVM isolation doesn't fit their threat shape (host-path identity required for `exec_*`; different trust model for MCP). Those stay on Phase 1's bwrap exec-profile (or remain unsandboxed for MCP, per its own trust model).
- Does not build a pre-warmed SmolVM pool. The ~50 ms warm number is sweet but the pool is additional lifecycle code; defer unless Phase E data says cold (~200 ms) is UX-painful.
- Does not ship a CI-built sandbox image artefact. Local-built for the pilot; Phase F (post-pilot keep decision) adds the CI pipeline if the pilot sticks.
- Does not change the `run_code` tool's user-facing contract (args, output shape, concurrency limits, timeout/memory defaults). The swap is purely the backend.
- Does not block the old `bwrap` backend from being chosen. It remains probe-selectable via `SANDBOX_BACKEND=bwrap` even after Phase D.
- Does not change approval-flow, risk-tier, or tool-cap policy.
