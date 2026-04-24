# Changelog

All notable changes to this project are recorded here. Entries are grouped by bundle/date.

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
- Replacing the bwrap backend with SmolVM / Firecracker microVM (see `claudedocs/research_microbsd-alternatives_2026-04-24.md`).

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
