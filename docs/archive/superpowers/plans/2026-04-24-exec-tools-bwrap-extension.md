# Phase 1 — Bring `exec_*` tools under bwrap (with cgroup limits)

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the largest sandboxing gap in bonobo-terminal — three of four code-execution tools (`exec_command`, `exec_script`, `exec_tool_chain`-via-inner-calls) currently run unconfined as the user, gated only by human approval. Bring them under bwrap with an `exec_profile` that allows project-directory work but blocks credential exfiltration, and add cgroup-based CPU/process/memory limits via `systemd-run`. Rename the misleading `services/tools/sandbox.ts` → `runAsUser.ts`. **Stays on Linux. No microVM dependency.** Sets the stage for a possible Phase 2 microVM (SmolVM/Firecracker) pilot of `run_code` later, but is independently shippable and the highest-ROI isolation work today.

**Origin:** `claudedocs/research_appjail-vs-linux-sandboxing_2026-04-24.md` (Phase 1 recommendation) and `claudedocs/research_microbsd-alternatives_2026-04-24.md` §5 (revised verdict — Phase 1 still wins regardless of microVM decision).

**Architecture:** Two new modules and one rename. `services/tools/runAsUser.ts` (renamed from `sandbox.ts`) keeps its current unsandboxed `runAsUser()` as the *fallback path* for sudo + non-Linux hosts. A new sibling `runAsUserSandboxed()` wraps the same shell invocation in bwrap + (when available) systemd-run cgroup scope. Profile generation lives in `config/sandboxPolicy.ts` next to the existing `buildBwrapArgs()` for `run_code`; the new `buildExecBwrapArgs()` shares the sensitive-file-mask machinery but has different default mounts (writable `cwd`, broader `$HOME` ro view, network-on-by-default). Tool wrappers (`execCommand.ts`, `execScript.ts`) opt into sandboxed mode via a new `runShell()` helper that picks `runAsUserSandboxed` when bwrap is available *and* the command isn't a sudo invocation, otherwise falls through to `runAsUser`. `exec_tool_chain` inherits the upgrade automatically — its inner calls go through the same `exec_command` / `exec_script` tool implementations.

**Tech Stack:** Bun, TypeScript, `bwrap` (already system dep), optional `systemd-run` (already used for `run_code`); `bun:test`.

**Spec source:** This roadmap is itself the spec; cross-references to research docs above.

---

## File Structure

**New files:**
- `server/src/__tests__/services/tools/runAsUserSandboxed.test.ts` — unit tests for the new sandboxed path; covers "writes inside cwd succeed," "reads from `/etc/passwd` succeed (ro)," "writes to `/etc/hosts` fail," "reads from `~/.ssh/id_ed25519` return masked content," "reads from `server/.auth-token` return masked content," "network on by default," "network off when `network: false`," "cgroup scope applied when systemd-run available," "fallback to runAsUser when bwrap unavailable."
- `server/src/__tests__/config/sandboxPolicy.execProfile.test.ts` — unit tests for `buildExecBwrapArgs` (mount ordering: cwd bind before sensitive masks; correct behaviour with HOME inside cwd vs HOME outside cwd; `network: false` adds `--unshare-net`).

**Modified files:**
- `server/src/services/tools/sandbox.ts` → **renamed** to `server/src/services/tools/runAsUser.ts`. Keep `runAsUser()` exported unchanged (API is the fallback contract). Add new exports:
  - `runAsUserSandboxed(command, opts)` — same signature as `runAsUser` plus `opts.network?: boolean` (default `true`) and `opts.execProfile?: "default" | "no-net"`.
  - `runShell(command, opts)` — auto-picker: returns `runAsUserSandboxed` when `isSandboxAvailable() && !looksLikeSudo(command)`, else `runAsUser`. This is the function tool wrappers call.
  - `looksLikeSudo(command)` — single regex export so policy lives in one place; reused by `execCommand.ts` to suppress the auto-picker.
- `server/src/config/sandboxPolicy.ts` — add:
  - `interface ExecProfileOpts { cwd: string; network: boolean; memoryHighMb?: number; cpuQuotaPct?: number; tasksMax?: number; }`
  - `buildExecBwrapArgs(opts: ExecProfileOpts): string[]` — mounts `/usr` `/lib` `/lib64` ro, `--proc /proc`, `--dev /dev`, `--tmpfs /tmp`, **rw-bind** `cwd` at its host path (so `git status` and tools that resolve paths see the real path), ro-bind `$HOME` *excluding* `cwd` (using bwrap layering), masks `~/.ssh`, `~/.config/gh`, `~/.config/git/credentials`, `~/.npmrc`, `~/.aws`, `.env*`, `.auth-token`. `--unshare-user --unshare-pid --unshare-ipc --unshare-uts`. `--unshare-net` only when `network: false`. `--die-with-parent`, `--new-session`, `--cap-drop ALL`. **Critical**: sensitive masks come AFTER cwd/HOME binds (bwrap is order-sensitive — same rule as the existing `buildBwrapArgs`).
  - `EXEC_SENSITIVE_PATHS` — array of relative-to-`$HOME` paths to mask: `[".ssh", ".config/gh", ".config/git/credentials", ".npmrc", ".aws", ".gnupg", ".kube/config", ".docker/config.json"]`. Plus the existing `SENSITIVE_PATTERNS` applied within `cwd`.
  - `buildSystemdRunPrefixExec(limits: { memoryHighMb: number; cpuQuotaPct: number; tasksMax: number; })` — generalises the existing `buildSystemdRunPrefix` (which only sets `MemoryMax`) by also emitting `-p CPUQuota=<n>%`, `-p TasksMax=<n>`, `-p MemoryHigh=<n>M`. Existing `buildSystemdRunPrefix` stays for `run_code` backward compat.
  - Defaults exported as `EXEC_PROFILE_DEFAULTS = { memoryHighMb: 1024, cpuQuotaPct: 200, tasksMax: 256 }`. Tunable via env later (out-of-scope).
- `server/src/tools/core/execCommand.ts` — replace `runAsUser(...)` with `runShell(...)`. **Sudo path stays on `runAsUser` directly** (sudo can't transit `--cap-drop ALL`); `runShell`'s auto-picker handles this via `looksLikeSudo`. Update import.
- `server/src/tools/core/execScript.ts` — replace both `runAsUser` call sites in `runScriptMode` and `runCommandsMode` with `runShell`. Update import. (Script mode already disallows sudo by convention; commands mode runs each command separately so the auto-picker per-command is correct.)
- `server/src/tools/download/youtubeDispatch.ts` — leave `runAsUser` calls **unchanged**. yt-dlp needs network + writes outside the project cwd (DOWNLOADS_DIR). Adding it to the sandbox is a Phase-1 stretch goal; defer to Phase 2.
- `server/src/tools/download/deviantartDispatch.ts` — same: leave `runAsUser` calls unchanged for now.
- `server/src/services/mcp/mcpToolDispatch.ts` — leave `runAsUser` unchanged. MCP tool subprocess invocations have their own trust model (they're explicit MCP server processes); not the same as model-generated shell.
- `server/src/routes/projects.ts` — change `runAsUser` → `runShell`. The `/api/projects/:id/scripts/:name/run` endpoint runs user-stored scripts under the project cwd; same threat shape as `exec_script`.
- `server/src/__tests__/services/tools/sandbox.test.ts` (if it exists; check first) → rename in import path.
- All other importers of `services/tools/sandbox.js` (per `grep` audit done 2026-04-24, current callers: `tools/core/execCommand.ts`, `tools/core/execScript.ts`, `tools/download/youtubeDispatch.ts`, `tools/download/deviantartDispatch.ts`, `services/mcp/mcpToolDispatch.ts`, `routes/projects.ts`) — update to import from `services/tools/runAsUser.js`. **Six files total.**
- `CLAUDE.md` — update the *Tools Directory* and *Tool safety guardrails* sections:
  - Note that `exec_command` and `exec_script` now run inside an `exec_profile` bwrap by default, with rw-bind cwd, ro-bind HOME excluding cwd, sensitive paths masked, network on by default.
  - Note that sudo invocations bypass the sandbox (cap-drop incompatible) and remain unconfined under approval.
  - Note that cgroup limits (1 GiB MemoryHigh, 200% CPUQuota = 2 cores, 256 TasksMax) apply via `systemd-run` when available; clamp values are exported from `sandboxPolicy.ts`.
  - Update the *Services Directory → root_* row that lists `sandbox.ts` to instead list `runAsUser.ts`.
- `CHANGELOG.md` — entry under "Unreleased" (or next version): "exec_command/exec_script/projects.runScript now run inside a bwrap exec_profile with sensitive-file masks and cgroup limits; sudo paths preserved unsandboxed; sandbox.ts renamed to runAsUser.ts."

**Deleted files:** none.

**Out of scope (Phase 2 candidates):**
- Sandboxing the download dispatchers (`youtubeDispatch`, `deviantartDispatch`) — they have legitimate writes outside `cwd`; needs a `download_profile`.
- Replacing the bwrap backend with SmolVM / Firecracker microVM — separate decision, see `research_microbsd-alternatives_2026-04-24.md` §3, §6.
- Per-conversation persistent sandbox identity / Podman container per session — separate larger redesign.
- Tightening `mcpToolDispatch` — different trust model (MCP servers are pre-approved processes, not LLM-generated shell).

---

## Sequencing

Three phases. Phase A is structural rename + new helpers (no behaviour change). Phase B threads the new helpers into the call sites (behaviour change behind a flag). Phase C removes the flag, updates docs, ships. Each task ends with a commit so the branch stays bisectable. Total scope: ~12 tasks, ~1.5–2 days of focused work.

---

## Phase A — Structural changes (no runtime behaviour change)

### Task 1 — Rename `sandbox.ts` → `runAsUser.ts`; update six importers

- [ ] `git mv server/src/services/tools/sandbox.ts server/src/services/tools/runAsUser.ts`
- [ ] Update the file's leading comment: replace *"Execute a command directly as the current user (no sandbox)"* with *"Direct (unsandboxed) command execution. The sandboxed path lives in `runAsUserSandboxed` (added in Task 4)."*
- [ ] Update imports in: `tools/core/execCommand.ts`, `tools/core/execScript.ts`, `tools/download/youtubeDispatch.ts`, `tools/download/deviantartDispatch.ts`, `services/mcp/mcpToolDispatch.ts`, `routes/projects.ts`. Bun resolves `.js` extensions; the changed import is `services/tools/sandbox.js` → `services/tools/runAsUser.js`.
- [ ] Re-grep to verify zero stragglers: `grep -rn "tools/sandbox" server/src` returns empty.
- [ ] `cd server && bun run typecheck` clean.
- [ ] `cd server && bun test src/__tests__/tools/core/execScript.test.ts` clean (sanity — exec_script touches the renamed file most heavily).
- [ ] **Commit:** `refactor(tools): rename services/tools/sandbox.ts → runAsUser.ts`.

### Task 2 — Add `looksLikeSudo` helper to `runAsUser.ts`

- [ ] Add module-level `const SUDO_RE = /\bsudo\b/;`. Export `looksLikeSudo(command: string): boolean`.
- [ ] **Reuse from `execCommand.ts`**: `execCommand.ts` already declares its own `SUDO_RE`; delete that local constant and import `looksLikeSudo` from `runAsUser.ts` instead. One source of truth.
- [ ] Test in the new `runAsUserSandboxed.test.ts` (created in Task 4) — defer the assertion until then.
- [ ] **Commit:** `refactor(tools): centralize sudo detection in runAsUser.ts`.

### Task 3 — Extend `sandboxPolicy.ts` with `EXEC_SENSITIVE_PATHS` and `buildSystemdRunPrefixExec`

- [ ] Add `EXEC_SENSITIVE_PATHS` constant (array of relative-to-$HOME paths). Document in JSDoc that masks apply *inside the HOME ro-bind* and that they're additive to the in-cwd `SENSITIVE_PATTERNS`.
- [ ] Add `EXEC_PROFILE_DEFAULTS` constant: `{ memoryHighMb: 1024, cpuQuotaPct: 200, tasksMax: 256 }`.
- [ ] Add `buildSystemdRunPrefixExec(limits)`. Internal helper — not used yet. Test in `sandboxPolicy.execProfile.test.ts` (Task 5).
- [ ] **Commit:** `feat(sandbox): add exec-profile constants and systemd-run cgroup builder`.

---

## Phase B — New sandboxed path, opt-in via `runShell` auto-picker

### Task 4 — Implement `runAsUserSandboxed` in `runAsUser.ts`

- [ ] Signature: `runAsUserSandboxed(command, opts: { cwd: string; timeout?: number; stdin?: string; onStdout?: (line: string) => void; network?: boolean; })` — superset of `runAsUser` opts.
- [ ] Internally: build `bwrap` args via `buildExecBwrapArgs({ cwd: opts.cwd, network: opts.network ?? true, ...EXEC_PROFILE_DEFAULTS })` (Task 6 implements this builder; stub-call here and the test in Task 5 uses a manual args spy).
- [ ] If `systemdRunAvailable` (already probed in `sandboxPolicy.ts`), prefix with `buildSystemdRunPrefixExec(EXEC_PROFILE_DEFAULTS)`.
- [ ] Final argv: `[...prefix, "bwrap", ...bwrapArgs, "--", "/bin/bash", "-c", command]`.
- [ ] Reuse the existing `Bun.spawn` + timeout + `killProcessTree` + output-limiting machinery from `runAsUser`. Refactor to a shared internal `executeWithLimits(argv, opts)` private function so both code paths share it. **Don't duplicate** the timer / output-cap / readLimited logic — that pattern is load-bearing and currently correct.
- [ ] If bwrap probe failed at startup (`!isSandboxAvailable()`), `runAsUserSandboxed` should **throw** a recognisable error, not silently fall back. Auto-picking is the caller's job; this function does what it advertises.
- [ ] **Commit:** `feat(tools): add runAsUserSandboxed for exec-tier bwrap execution`.

### Task 5 — Tests for `runAsUserSandboxed`

- [ ] `server/src/__tests__/services/tools/runAsUserSandboxed.test.ts`. Each test uses a tmpdir as `cwd` and asserts on stdout/stderr/exitCode.
- [ ] Test cases (all gated on `await probeBwrap()` returning true; otherwise `test.skip` with a clear message — CI image must have bwrap):
  - `writes inside cwd succeed` — `echo hi > out.txt && cat out.txt`
  - `reads from /etc/passwd succeed` — `cat /etc/passwd | head -1`
  - `writes to /etc/hosts fail with EROFS or EACCES`
  - `~/.ssh masked` — touch a fake `~/.ssh/id_ed25519` in test setup *outside* tmpdir cwd, then `cat ~/.ssh/id_ed25519` returns empty
  - `.env in cwd masked` — write `.env` containing `SECRET=hi` then `cat .env` returns empty
  - `network on by default` — `getent hosts example.com` exits 0 (or skip if test env lacks DNS — note in skip reason)
  - `network: false unshares` — same command exits non-zero
  - `cgroup scope applied when systemd-run available` — assert via `systemctl status` or by inspecting the spawned argv (intercept Bun.spawn for this assertion; pure unit-level)
  - `throws when sandbox unavailable` — manually flip the cached probe result to false, expect throw
- [ ] `cd server && bun test src/__tests__/services/tools/runAsUserSandboxed.test.ts` green.
- [ ] **Commit:** `test(sandbox): cover runAsUserSandboxed paths`.

### Task 6 — Implement `buildExecBwrapArgs` in `sandboxPolicy.ts`

- [ ] Skeleton mirrors `buildBwrapArgs`, but for the `exec_profile` shape:
  ```
  --ro-bind /usr /usr
  --ro-bind /lib /lib
  --ro-bind /lib64 /lib64   (if exists)
  --symlink usr/bin /bin
  --proc /proc
  --dev /dev
  --tmpfs /tmp
  --bind {cwd} {cwd}                          # rw, identity-mapped
  --ro-bind ${HOME} ${HOME}                   # ro overlay
  --bind {cwd} {cwd}                          # re-bind (overlays HOME's view of cwd back to rw)
  for path in EXEC_SENSITIVE_PATHS:
    if exists ${HOME}/{path}:
      --ro-bind /dev/null ${HOME}/{path}      # mask AFTER HOME bind
  for pat in SENSITIVE_PATTERNS:
    if exists {cwd}/{pat}:
      --ro-bind /dev/null {cwd}/{pat}         # mask AFTER cwd re-bind
  --chdir {cwd}
  --unshare-user --unshare-pid --unshare-ipc --unshare-uts
  if not network: --unshare-net
  --die-with-parent --new-session --cap-drop ALL
  ```
- [ ] **Order is load-bearing** — the existing `buildBwrapArgs` JSDoc warns about this. Replicate the warning on `buildExecBwrapArgs`. Add a unit test that the args array contains `--bind {cwd} {cwd}` *after* the HOME ro-bind, and that `--ro-bind /dev/null ...` mask args appear *after* both binds.
- [ ] Edge case: when `cwd` is *outside* `$HOME` (rare but possible — say `/tmp/something`), skip the re-bind layering and just rw-bind cwd, ro-bind HOME. The cwd path needs no mask since it's not under HOME.
- [ ] Edge case: when `cwd` *equals* `$HOME` (some weird user), the rw-bind wins (HOME is the project) and sensitive-path masks still apply.
- [ ] Tests in `sandboxPolicy.execProfile.test.ts` cover: cwd-inside-HOME, cwd-outside-HOME, cwd-equals-HOME, network=true, network=false, mask order with a fake HOME containing `.ssh/`, mask order with `.env` in cwd.
- [ ] **Commit:** `feat(sandbox): buildExecBwrapArgs for exec-profile bwrap mounts`.

### Task 7 — Implement `runShell` auto-picker in `runAsUser.ts`

- [ ] `runShell(command, opts)` returns `runAsUser(...)` when `looksLikeSudo(command) || !isSandboxAvailable()`, else `runAsUserSandboxed(...)`.
- [ ] Add a structured log line at info level on the first call only: *"runShell: routing exec-tier commands through bwrap exec_profile (cgroup limits: ...)."* — a one-time visibility nudge so operators know the new behaviour kicked in. Subsequent calls quiet.
- [ ] When falling back to `runAsUser` due to sudo, log at debug: *"runShell: sudo detected, bypassing sandbox for: <first 60 chars>"*. Helps audit.
- [ ] Unit test: with bwrap available, plain command picks sandboxed; sudo command picks unsandboxed; with bwrap unavailable, both pick unsandboxed.
- [ ] **Commit:** `feat(tools): runShell auto-picker (sandboxed vs runAsUser)`.

---

## Phase C — Wire `runShell` into call sites; update docs

### Task 8 — Migrate `execCommand.ts` to `runShell`

- [ ] Replace the single `runAsUser(actualCommand, …)` call with `runShell(actualCommand, …)`. The `actualCommand` already accounts for sudo rewriting; `runShell`'s `looksLikeSudo` check on the rewritten string still matches `\bsudo\b` so sudo correctly bypasses.
- [ ] Delete the local `SUDO_RE` constant; import `looksLikeSudo` from `runAsUser.js` (Task 2 already centralised it). The sudo-detection branch in `exec_command` itself stays — that's the *password prompt* logic, separate from the *sandbox bypass* logic.
- [ ] Test: existing `execCommand.test.ts` (if present; check first via `find`) should still pass. Add one new case: a non-sudo command lands in the sandboxed path; assert via spying on `runShell` (or — if the test file doesn't exist — covered by E2E in Task 11).
- [ ] **Commit:** `feat(exec_command): route through bwrap exec_profile`.

### Task 9 — Migrate `execScript.ts` to `runShell`

- [ ] Replace both `runAsUser(...)` call sites (one in `runScriptMode`, one in `runCommandsMode`) with `runShell`.
- [ ] In `runCommandsMode`, the per-command `runShell` call means each command is independently sandboxed — this is correct (and stronger than wrapping the whole loop, because a sudo command in position 5 doesn't taint the sandbox of the other 9).
- [ ] Update the existing `execScript.test.ts` to: add a "writes outside cwd are blocked" case, an "cwd writes succeed" case, and a "set -euo pipefail still fires" case (sandbox doesn't change shell semantics).
- [ ] **Commit:** `feat(exec_script): route through bwrap exec_profile`.

### Task 10 — Migrate `routes/projects.ts` to `runShell`

- [ ] Single call site at `routes/projects.ts:278` in the script-run handler. Replace with `runShell`.
- [ ] No new tests required (this is a thin route handler; integration covered by exec_script tests).
- [ ] **Commit:** `feat(projects-route): route stored-script execution through runShell`.

### Task 11 — Smoke / integration test

- [ ] Add `server/src/__tests__/integration/execTools.sandbox.test.ts` (new file). Skip-on-non-Linux. Cases:
  - `exec_command: "ls -la"` in a tmpdir cwd succeeds, sees the dir contents.
  - `exec_command: "cat ~/.ssh/known_hosts"` returns empty / non-existent (masked).
  - `exec_command: "echo hi > /tmp/test_$$ && cat /tmp/test_$$"` succeeds (tmpfs is writable inside sandbox; note: `/tmp` is sandbox-internal tmpfs, so the file vanishes after).
  - `exec_command: "echo hi > /etc/passwd"` fails.
  - `exec_command: "sudo -n echo hi"` — non-interactive sudo — bypasses sandbox; if sudo is configured for this user, succeeds; else exits non-zero with sudo's own error. Either is fine, the assertion is "the command ran outside bwrap" (assertable via tracking `runAsUser` invocations through a module spy).
  - `exec_script: { commands: ["pwd", "ls"] }` — both commands run in cwd.
  - `exec_tool_chain` body that calls `exec_command` — confirms the chain inherits the sandboxed exec automatically.
- [ ] **Commit:** `test(integration): exec-tier sandbox enforcement`.

### Task 12 — Documentation pass

- [ ] Update `CLAUDE.md`:
  - In *Tool safety guardrails* — add bullet: "exec_command, exec_script, projects script runner: bwrap exec_profile by default — rw-bind cwd, ro-bind HOME with sensitive masks (.ssh, gh, npmrc, aws, gnupg, kube, docker creds, .env*, .auth-token), network on by default, cgroup limits via systemd-run (1 GiB MemoryHigh / 200% CPU / 256 TasksMax). Sudo invocations bypass the sandbox (cap-drop incompatible) and remain unconfined under approval."
  - In *Services Directory → root* — replace the `sandbox.ts` row with `runAsUser.ts`.
  - In *Tool system table* — no change required (tool names/triggers unchanged).
- [ ] Add the new `runAsUser.ts` to the *Tools Directory* short blurb if appropriate.
- [ ] `CHANGELOG.md` — add the entry described in *File Structure*.
- [ ] **Commit:** `docs: reflect exec_profile sandboxing in CLAUDE.md and CHANGELOG`.

---

## Verification

- [ ] Full test sweep: `cd server && bun test` green.
- [ ] Type-check: `cd server && bun run typecheck` clean.
- [ ] Manual smoke (single human-driven run): start `bun run dev:hot`, send a chat that invokes `exec_command: "cat ~/.ssh/id_ed25519"` — confirm the model gets back empty content (not the actual key). Send a chat that invokes `exec_command: "sudo -n true"` — confirm sudo path still works (or fails gracefully if sudo not configured).
- [ ] Confirm logs show the one-time "routing through bwrap exec_profile" line on first exec.
- [ ] Frontend: no UI changes required; the approval flow is unchanged. Optional polish: the approval modal could surface a small "🛡 sandboxed" badge when the auto-picker chose the sandboxed path. Out of scope for Phase 1; tag as a Phase-2 nice-to-have.

---

## Risks and mitigations

1. **Risk: a tool the model uses legitimately needs to write outside `cwd` (e.g. tweaking a global config under `~/.config/`).** Mitigation: the sandbox is on by default but the auto-picker bypasses for sudo. For non-sudo writes-outside-cwd, the command will fail visibly with EROFS/EACCES — the user sees the failure, can either approve a `sudo` command, or we extend `runShell` later with an explicit `unsandboxed: true` opt-out per call. Don't pre-build the opt-out; wait for a real need.
2. **Risk: bwrap probe fails on the dev host (e.g. unprivileged userns disabled in some kernel config).** Mitigation: the probe already exists for `run_code`; reuse the same gate. When unavailable, `runShell` transparently falls back to `runAsUser` (same behaviour as today) and logs once. Nothing breaks.
3. **Risk: cgroup limits are too tight and a legit `bun install` gets killed.** Mitigation: defaults are generous (1 GiB MemoryHigh = soft limit, not hard kill; 200% = 2 cores; 256 TasksMax). `MemoryHigh` triggers reclaim, not OOM-kill. If real workloads push past, raise via env var (out of scope for Phase 1; trivial to wire later).
4. **Risk: `bwrap`'s mount layering for "rw cwd inside ro HOME" is subtly broken on some kernels.** Mitigation: covered by the dedicated unit test in Task 6 (cwd-inside-HOME); CI catches drift. The pattern is well-trodden in flatpak/podman; not novel.
5. **Risk: `exec_tool_chain` inner calls now sandbox even when the chain author "expected" host access.** Mitigation: this *is* the goal; the previous behaviour was the bug. The chain still gets per-inner-call approval; if a write outside cwd is needed, the same sudo or future `unsandboxed: true` opt-out mechanism applies.

---

## What this does NOT do

- Does not add SmolVM / Firecracker / any microVM. That's a Phase-2 decision tied to whether the threat model evolves toward "remove human approval" — see `claudedocs/research_microbsd-alternatives_2026-04-24.md` §4 decision tree.
- Does not sandbox `youtubeDispatch`, `deviantartDispatch`, or `mcpToolDispatch`. Different trust shapes; deferred.
- Does not add per-conversation persistent sandboxes or container-per-session. That's a different architectural direction (Podman/Incus/systemd-nspawn class).
- Does not change the approval flow, risk-tier table, or tool-cap policy. Pure isolation upgrade behind the existing approval gate.
