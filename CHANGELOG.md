# Changelog

All notable changes to this project are recorded here. Entries are grouped by bundle/date.

## 0.1.0-beta — 2026-05-XX

First private beta. Self-hosted dev agent with chat (remote providers or host-side Ollama), Qdrant-backed semantic memory, Meilisearch keyword index, Crawl4AI web scraping, file read/write, terminal & SSH tooling, OSC 633 typed-block protocol, and bwrap-sandboxed command execution.

### Bundle

`docker compose up -d` ships four containers:
- `bonobo-app` — Bun + Hono backend, React 19 frontend (CPU-only, multi-stage Alpine build)
- `qdrant/qdrant:v1.12.4` — vector store
- `getmeili/meilisearch:v1.11` — keyword index
- `unclecode/crawl4ai:0.8.6` — headless-browser scraper

Entrypoint seeds `.auth-token`, `hosts.json`, `capability-bindings.json`, and `sandbox-status.json` on first boot. Optional `OLLAMA_HOST_BRIDGE=1` mode auto-binds `embed` / `summarize` / `summarize.fast` to a host-side Ollama instance.

### Known limitations

- CPU-only image, no GPU acceleration inside the bundle. Run `ik_llama.cpp` on the host if you want fast local inference.
- In-chat terminal panel is degraded — `bun-pty` native lib is glibc-only and the bundle is Alpine/musl. `exec_command` / `exec_script` / `run_code` still work.
- No video generation / ComfyUI / MeTube / yt-dlp inside the bundle.
- `bwrap` sandbox usually falls back to `unconfined` inside Docker (kernel disallows unprivileged user namespaces). Settings → Diagnostics reflects the active mode.
- HTTP only — no TLS, no multi-user, no external exposure designed.
- Memory + summarization require host-side Ollama. Without it, both tools return a friendly degradation message and the Diagnostics banner tells you to install Ollama.
- Module-cache pollution causes ~74 tests to "fail" when `bun test` runs the full suite. All pass per-file. Run `bun test src/__tests__/<dir>` per directory if you need green output. See `docs/superpowers/notes/2026-05-16-test-failure-clusters.md`.
- No migration tooling between beta versions; back up the `bonobo-data` and `bonobo-conversations` volumes before upgrading.

Full guide: [docs/beta/getting-started.md](docs/beta/getting-started.md). Full caveat list: [docs/beta/known-issues.md](docs/beta/known-issues.md).

## 2026-04-24 — SmolVM backend for run_code (Phase 2 pilot, full migration)

### Added

- `scripts/install-smolvm.sh` — pinned SmolVM v0.5.20 installer with SHA256 verification. Installs the full bundle (wrapper + smolvm-bin + libkrun shared libs + ext4 templates + agent-rootfs, ~1 GiB) to `~/.local/share/smolvm/`; symlinks the wrapper at `~/.local/bin/smolvm`. Idempotent. Refuses on checksum mismatch.
- `scripts/warmup-sandbox-images.sh` — pre-pulls the three OCI images SmolVM needs so subsequent `run_code` invocations hit warm cache and don't need network access.
- `services/sandbox/sandboxBackend.ts` — `SandboxBackend` interface + `SandboxExecOpts` / `SandboxExecResult` + `SandboxSetupError` exception class.
- `services/sandbox/bwrapBackend.ts` — extracted from runCode.ts, satisfies `SandboxBackend`.
- `services/sandbox/smolvmBackend.ts` — libkrun microVM backend. Per-invocation staging dir to satisfy virtiofs's directory-only mount constraint (`$stage/sandbox/script.<ext>`, `$stage/input/<basename>`). Maps to `smolvm machine run -v ... --mem ... --timeout {ms}ms`. No `--net` flag → default no outbound. Strips smolvm's 2-line stdout prologue. Throws `SandboxSetupError` on smolvm-wrapper failures (binary missing, image pull, mount validation).
- `services/sandbox/sandboxImages.ts` — per-language OCI image map: `python:3.12-alpine`, `bash:latest`, `oven/bun:alpine` (handles js + ts).
- `services/sandbox/probe.ts` — unified `probeSmolvm()` + `pickBackend(limitsOverride)`. Override precedence: `SANDBOX_BACKEND` env > `limits.json.sandboxBackend` > `auto` (smolvm preferred when probe passes). Forced overrides do NOT silently fall back — return null so operators see the failure loudly.
- `services/sandbox/dispatcher.ts` — `executeWithFallback()`: picks the primary backend, transparently retries through bwrap on `SandboxSetupError` from smolvm. User-script failures (non-zero exit, timeouts) propagate as normal results — no fallback.
- `services/sandbox/pidTracker.ts` — shared orphan-PID killer registered lazily on first `trackPid()` call. Both backends use it.
- `limits.json.sandboxBackend` — operator-tunable backend selector (`auto` / `smolvm` / `bwrap`). Schema enum-validated.
- `server/.env.example` — `SANDBOX_BACKEND`, `SMOLVM_BIN`, `SMOLVM_BUNDLE_DIR`.
- `docs/reference/sandbox-smolvm.md` — operator-facing install / usage / override / revert guide.
- `docs/archive/superpowers/plans/2026-04-24-smolvm-run-code-migration.md` — five-phase plan with six-point Phase E decision checklist.
- Tests: 6 dispatcher tests, 9 probe-gated SmolVM-execution tests, 4 cross-backend parity tests (bwrap == smolvm stdout for hello-world per language), 19 pure argv/layout tests, 15 probe selection tests. **123/123 sandbox-area tests pass.**

### Changed

- `tools/core/runCode.ts` — backend dispatch via `executeWithFallback()` instead of inline bwrap argv/spawn. Concurrency gate, tmpdir lifecycle, output-file copy, stdout truncation, LLM heartbeat all stay here. Result JSON now includes `backend_used` and `backend_fallback_reason` fields.
- Default `run_code` backend on hosts with both available: **SmolVM**. SmolVM unavailable → silent fallback to bwrap. Both unavailable → user-visible error.

### Known divergence (documented in `services/sandbox/smolvmBackend.ts` header)

- bwrap masks `.env` / `.auth-token` / `credentials.json` in the project cwd by overlaying `/dev/null`. SmolVM's virtiofs cannot do per-file overlays, so when SmolVM mode mounts cwd ro at `/workspace`, those files are readable inside the guest. Mitigations: no outbound network by default, single-user system, user-visible chat stream where any leak would surface. **Phase E observation gate decides whether to add a pre-staged sanitized CWD mirror or accept.**

### Out of scope (Phase F+)

- Custom combined OCI image baked with all 3 interpreters (one pull instead of three).
- Pre-warmed SmolVM pool (~50ms warm vs ~200ms cold).
- CI image-build pipeline / registry artifact.
- macOS host support (SmolVM upstream does Hypervisor.framework; bonobo is Linux-first).
- `exec_*` migration to microVM — research §4 excludes (breaks host-path identity).

## 2026-04-24 — exec_* tools brought under bwrap exec_profile

### Added

- `runAsUserSandboxed(command, opts)` and `runShell(command, opts)` in `services/tools/runAsUser.ts`. `runShell` is the auto-picker — routes through bwrap when available, falls back to `runAsUser` (unsandboxed) for sudo invocations and on hosts where bwrap is unavailable.
- `buildExecBwrapArgs(opts)`, `EXEC_HOME_ALLOWLIST`, `EXEC_PROFILE_DEFAULTS`, and `buildSystemdRunPrefixExec(limits)` in `config/sandboxPolicy.ts`. The exec_profile uses an **allowlist** for HOME mounts — tmpfs `$HOME` plus ro overlays for `~/.gitconfig`, `~/.bun`, `~/.config/bun`. Everything else under HOME is invisible (credential paths blocked by absence, not blocklist).
- `looksLikeSudo(command)` exported from `runAsUser.ts` — single source of truth for the sudo-bypass decision; previously duplicated in `execCommand.ts`.
- Pure unit tests: `__tests__/config/sandboxPolicy.execProfile.test.ts` (26 cases — mount ordering, network policy, allowlist, sensitive masks, edge cases on cwd location).
- Integration tests: `__tests__/services/tools/runAsUserSandboxed.test.ts` (17 cases — bwrap-gated, skip cleanly when `probeBwrap()` returns false; covers cwd writes, /etc read-only, in-cwd file masks, tmpfs HOME visibility, network: false, sudo bypass).

### Changed

- `services/tools/sandbox.ts` **renamed** to `services/tools/runAsUser.ts`. The previous name was actively misleading (file's own comment said "no sandbox"). Six importers updated: `tools/core/{execCommand,execScript}.ts`, `tools/download/{youtubeDispatch,deviantartDispatch}.ts`, `services/mcp/mcpToolDispatch.ts`, `routes/projects.ts`, plus the test mock in `__tests__/services/mcp/mcpToolDispatch.test.ts`.
- `tools/core/execCommand.ts` — now routes non-sudo commands through `runShell` (sandboxed by default). Sudo path unchanged: still goes through `runAsUser` directly because `--cap-drop ALL` is incompatible with sudo. Local `SUDO_RE` removed; imports `looksLikeSudo` from `runAsUser.ts`.
- `tools/core/execScript.ts` — both modes (script + commands) route through `runShell`. In commands-mode each command auto-picks independently, so a sudo command at position N bypasses without tainting the sandbox of the others.
- `routes/projects.ts` — `/api/projects/:id/scripts/:name/run` routes through `runShell`. Same threat shape as `exec_script`.
- `config/sandboxPolicy.ts` bwrap probe now uses `/usr/bin/true` and conditionally mounts `/lib64`, fixing failures on Ubuntu 25.10 where `/usr/bin/true → gnutrue` symlink chain combined with missing `/lib64` made the probe report no-bwrap on hosts that actually had it working.

### Out of scope (Phase 2 candidates)

- Sandboxing `youtubeDispatch` / `deviantartDispatch` (legitimate writes outside cwd; needs a `download_profile`).
- Sandboxing `mcpToolDispatch` (different trust model — MCP servers are pre-approved processes).
- Replacing the bwrap backend with SmolVM / Firecracker microVM (see `docs/research/microbsd-alternatives.md`).

## 2026-04-17 — B5: Download & exec merges

### Removed

- `download_youtube` tool. Absorbed into `download_media(url, site?, options?)` with URL-based site auto-detection and explicit override.
- `download_deviantart` tool. Same — absorbed into `download_media`.
- `batch_commands` tool. Absorbed into `exec_script` commands-mode; `exec_script` now accepts either `script: string` (pipefail-gated, unified output) or `commands: string[]` (per-command structured output, MAX_COMMANDS=10, `stop_on_error` default true). Validation requires exactly one mode.

### Added

- `download_media` tool — dispatches to site-specific implementations (`youtubeDispatch.ts` / `deviantartDispatch.ts`) based on URL host, with explicit `site` parameter override for proxied frontends.

## 2026-04-17 — B1: Removals & exec_tool_chain hardening

### Removed

- `get_working_directory` tool. Duplicated `context.cwd` and `exec_command pwd` with two lines of real code. Models should use either the implicit cwd in the system prompt or `exec_command pwd`.
- `generate_diagram` tool. 27-line pass-through to `mermaidAgentService` whose fallback already told the model to write mermaid inline. Models write mermaid blocks directly; `generate_network_diagram` stays for network-topology-specific collection.

### Changed

- `exec_tool_chain` now surfaces a pre-flight plan alongside the code during the upfront approval prompt. The plan lists inner tool calls extracted via static AST, each with a risk-tier badge. Chains containing dynamic or in-loop calls display a one-line warning.
- `exec_tool_chain` inner calls at `write` or `execute` risk tier now fire per-call approval prompts inside the chain. The user can approve a single call, approve all remaining risky calls in the chain, or reject. Rejection aborts the chain even when the chain body wraps the call in `try/catch`. MCP tools with no known risk tier are gated as `execute` inside chains (stricter than the normal auto-approve path).
