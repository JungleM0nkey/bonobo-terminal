# Bonobo Terminal — Documentation Index

Documentation is organized into five top-level folders. Mirror of the `server/docs/` structure — folded back into the project root in 2026-04 (see CHANGELOG).

| Folder | Purpose |
|---|---|
| [`api/`](api/README.md) | REST + SSE API reference, grouped by domain. Source of truth: the Postman collection. |
| [`reference/`](reference/) | Operator and developer reference docs (sandbox, MCP, component viewer, 3D graph, downloads, network diagram). |
| [`research/`](research/) | Research reports and design explorations (architecture, sandboxing alternatives, tool-calling benchmarks, etc.). |
| [`roadmaps/`](roadmaps/) | Active plans, specs, and roadmaps still in flight. |
| [`archive/`](archive/) | Resolved or superseded docs kept for historical reference (regression reports, old migration plans, retired specs in `superpowers/`). |

## Conventions

- File names use **lowercase kebab-case** (e.g. `mcp-integration.md`, not `MCP-INTEGRATION.md`).
- API docs are named `api-<group>.md`.
- Cross-doc links use **relative paths** (e.g. `../research/microbsd-alternatives.md`).
- Once a doc's subject is shipped/resolved, it moves to `archive/`. Don't delete — historical context for plans-of-record matters.

## Repo-root docs

A handful of docs live at the repo root by convention:

- [`README.md`](../README.md) — project overview and quickstart.
- [`CLAUDE.md`](../CLAUDE.md) — Claude Code reference (architecture, tools, conventions).
- [`AGENTS.md`](../AGENTS.md) — runtime/toolchain guidance for AI agents.
- [`CHANGELOG.md`](../CHANGELOG.md) — release notes.
