# Changelog

All notable changes to this project are recorded here. Entries are grouped by bundle/date.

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
