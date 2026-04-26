# CLI-Anything Research Report

**Date:** 2026-04-23
**Source:** [HKUDS/CLI-Anything](https://github.com/HKUDS/CLI-Anything) (Apache-2.0, ~32k GitHub stars)
**Prepared for:** Bonobo Terminal Toolbox integration evaluation

---

## 1. Project Overview

CLI-Anything is a research project from HKUDS that auto-generates structured CLI interfaces for GUI applications, making any software agent-native. Given a codebase or software path, it produces a production-ready Python Click CLI with REPL, JSON output, undo/redo, tests, and AI-discoverable SKILL.md — backed by the *real* application, not reimplementations.

**Key numbers:**
- 518 commits, 35+ application harnesses (GIMP, Blender, LibreOffice, OBS Studio, etc.)
- 2,269 tests with 100% pass rate (unit + E2E + subprocess layers)
- Platform support: Claude Code, Pi, OpenClaw, OpenCode, Codex, Qodercli, GitHub Copilot CLI, Goose

**Core philosophy:** "Today's Software Serves Humans. Tomorrow's Users will be Agents." CLI-Anything bridges the gap by transforming human-designed software into agent-native tools.

---

## 2. What CLI-Anything Actually Does

### The 7-Phase Generation Pipeline

When you run `/cli-anything ./gimp`, the system executes:

1. **Analyze** — Scans source code, maps GUI actions to API calls, identifies the backend engine
2. **Design** — Architects command groups, state model, output formats
3. **Implement** — Builds Click CLI with REPL, JSON output mode, undo/redo
4. **Plan Tests** — Creates TEST.md with unit + E2E test plans
5. **Write Tests** — Implements comprehensive test suite
6. **Document** — Updates TEST.md with results
7. **Publish** — Creates `setup.py`, installs to PATH

**Refinement loop:** `/cli-anything:refine ./gimp` performs gap analysis and incrementally expands coverage.

### Example Output

```bash
# Install a generated CLI
cd gimp/agent-harness && pip install -e .

# Use it
cli-anything-gimp --help
cli-anything-gimp project new --width 1920 --height 1080 -o poster.json
cli-anything-gimp --json layer add -n "Background" --type solid --color "#1a1a2e"

# Or enter interactive REPL
cli-anything-gimp
```

### The REPL Skin (`repl_skin.py`)

A ~500-line Python module providing branded terminal UI across all generated CLIs:
- Box-drawing character banners with software-specific accent colors
- Structured prompts with project context and modification state
- `skin.success()`, `skin.error()`, `skin.warning()`, `skin.info()` styled messages
- `skin.table()` for formatted output
- `skin.progress()` for progress bars
- `prompt_toolkit` integration for history, auto-suggest, completions

### The SKILL.md System

Each generated CLI ships with a canonical `SKILL.md` at `skills/cli-anything-<software>/SKILL.md`. This is an AI-discoverable skill definition that enables agents to:
- Discover the CLI's capabilities via skill registries
- Understand command structure and usage
- Generate correct command invocations
- Handle output programmatically (JSON mode)

**SKILL.md structure:**
- YAML frontmatter with name/description for skill discovery
- Command groups with all subcommands documented
- Usage examples for common workflows
- Agent-specific guidance (JSON output, error handling)

### CLI-Hub Package Manager

```bash
pip install cli-anything-hub
cli-hub install blender    # Browse, install, manage community CLIs
```

Agents can autonomously discover and install CLIs they need via the meta-skill.

---

## 3. Bonobo Terminal Architecture Summary

**Monorepo with two Bun workspaces:**

| Workspace | Entry | Stack | Port |
|-----------|-------|-------|------|
| `server/` | `server/src/index.ts` | Bun + Hono + TypeScript | 3000 |
| `src/` | `src/main.tsx` | React 19 + Mantine 8 + Vite 6 | 5173 |

**Key systems:**
- **27+ built-in tools** registered via `registerTool()` side-effect pattern in `server/src/tools/`
- **MCP integration** connecting to Airis Gateway, Crawl4AI, SearXNG via SSE/stdio
- **CLI-as-Tool-Layer** (`cliToolLayer.ts`) with `ocli` (OpenAPI-to-CLI) and `mcp2cli` (MCP-to-CLI) for token-efficient tool discovery
- **Tool discovery** via `find_tool`/`call_tool` meta-pattern (7 discoverable tools behind a discovery layer)
- **16-tool cap** enforced by `toolRouter.ts` with keyword-gated injection
- **SSE streaming** for chat, **WebSocket** for terminal PTY and tool approval
- **exec_command** tool for shell execution with sudo support

---

## 4. Component Analysis: What Can Be Adopted

### 4.1 SKILL.md Pattern for Bonobo Tools

**Status:** Not currently in bonobo. Bonobo uses static `tool-definitions.json`.

**Value:** HIGH. A SKILL.md-style system would let bonobo's tools, MCP servers, and `ocli` profiles self-document in a machine-readable format. The LLM could reason about capabilities rather than relying on hardcoded descriptions.

**How it would work:**
```
docs/skills/
├── exec-command/SKILL.md      # Shell execution capabilities
├── mcp/SKILL.md               # MCP server discovery
├── ocli-profiles/SKILL.md     # API profile management
└── ...                        # One per tool category
```

**Effort:** Medium. The pattern is well-documented in CLI-Anything's `guides/skill-generation.md`. Bonobo already has `cliToolLayer.ts` which follows a similar discover→describe→execute pattern.

**Recommendation:** Adopt this pattern for bonobo's tool discovery system. Replace or augment `tool-definitions.json` with per-tool SKILL.md files.

### 4.2 Real-Software Backend Pattern

**Status:** Bonobo already calls real software via `exec_command`. CLI-Anything's innovation is generating valid intermediate files (ODF, MLT XML, bpy scripts) then invoking real software for rendering.

**Value:** HIGH for specific tasks. Enables bonobo to control tools like Blender or LibreOffice for document rendering, 3D rendering, video processing.

**How it would work:**
```
Agent: "Render this Blender scene to PNG"
→ bonobo generates a .blend CLI script via ocli/blender profile
→ calls real Blender: blender --background --python script.py
→ returns the rendered PNG
```

**Effort:** Medium. Would require creating profile definitions for each target software (similar to existing `ocli` profiles for OpenAPI specs).

**Recommendation:** Use CLI-Anything CLIs as external executables via existing `exec_command`. For deep bonobo integration, study the intermediate-file generation approach.

### 4.3 REPL Skin / Structured Output

**Status:** Bonobo uses SSE streaming to frontend. No terminal REPL.

**Value:** MEDIUM. The *concepts* (structured output, status display, progress indicators) could inspire richer tool response formatting. The actual Python `repl_skin.py` is not applicable.

**Recommendation:** Not directly applicable. Study concepts for frontend UI enrichment, not code adoption.

### 4.4 Test Methodology

**Status:** Bonobo has no systematic test approach for tools.

**Value:** MEDIUM if bonobo grows more complex tools. CLI-Anything's 4-layer test strategy:
1. Unit tests (synthetic data, no external deps)
2. E2E tests — native (project file generation pipeline)
3. E2E tests — true backend (invokes real software)
4. CLI subprocess tests (invokes installed command)

**Recommendation:** If bonobo adds complex tools (e.g., Blender integration), adopt this methodology. Not relevant for current scope.

### 4.5 The 7-Phase CLI Generation Pipeline

**Status:** Core CLI-Anything innovation. Not applicable to bonobo.

**Value:** NONE for bonobo. This is a CLI *generator* for AI coding agents. Bonobo is a dev interface that *uses* tools, not an AI coding agent that builds CLIs.

**Recommendation:** Do not adopt. This solves a different problem.

### 4.6 CLI-Hub / Package Registry

**Status:** CLI-Anything's package manager for generated CLIs.

**Value:** LOW for bonobo. Bonobo connects to MCP servers and manages API profiles internally, not as installable packages.

**Recommendation:** Not applicable. Bonobo doesn't need to manage pip-installed CLI packages.

### 4.7 Per-Software Harnesses (GIMP, Blender, etc.)

**Status:** Standalone PyPI packages produced by CLI-Anything.

**Value:** MEDIUM. These are *outputs* of CLI-Anything, not inputs. Bonobo could invoke them via `exec_command` if installed.

**How to use:**
```bash
# Install desired harnesses on the system
pip install cli-anything-blender
pip install cli-anything-gimp

# Bonobo can now invoke them via exec_command
cli-anything-blender render scene --output /tmp/out.png
```

**Recommendation:** Low integration effort, high value for specific tasks. No code changes to bonobo needed — just ensure the harnesses are installed on the system.

### 4.8 CLI-Anything as a Bonobo Tool

**Status:** Possible new tool in bonobo.

**Value:** MEDIUM. A `cli-anything` tool in bonobo that:
1. Calls `exec_command("/cli-anything <software>")` to generate a harness
2. Installs it via `pip install -e`
3. Registers new CLI commands with bonobo's system

**Effort:** Medium. Would require wrapping the CLI-Anything generation flow.

**Recommendation:** Consider as a future enhancement if there's demand for on-the-fly CLI generation from bonobo.

---

## 5. Integration Recommendations Summary

| Priority | Action | Effort | Rationale |
|----------|--------|--------|-----------|
| **High** | Adopt SKILL.md pattern for bonobo tool discovery | Medium | Replaces static JSON with agent-readable self-documentation |
| **High** | Use CLI-Anything CLIs as external executables via `exec_command` | None | No code changes; just install harnesses on system |
| **Medium** | Study CLI-Anything's intermediate-file generation for deep software integration | Low | Enables rendering tasks (Blender, LibreOffice) |
| **Medium** | Adopt test methodology if complex tools are added | Medium | Rigorous 4-layer testing pattern |
| **Low** | CLI-Anything as a bonobo tool | Medium | On-the-fly CLI generation if needed |
| **None** | 7-phase generation pipeline | N/A | Wrong problem space |
| **None** | CLI-Hub package manager | None | Bonobo doesn't manage pip packages |
| **None** | REPL skin (Python) | N/A | Bonobo is TypeScript, frontend-driven |

---

## 6. Risks & Considerations

### Scope Creep
CLI-Anything is a research project with very active development (518 commits). Adopting its *methodology* rather than its *code* is safer. The project is targeting AI coding agents (Claude Code, Codex), while bonobo has a different architecture and user base.

### Python/TypeScript Bridge
CLI-Anything harnesses are Python/Click. Bonobo is TypeScript/Bun. Direct code integration requires careful bridging. Using harnesses as external processes via `exec_command` avoids this friction entirely.

### Maintenance Burden
CLI-Anything's 35+ per-software harnesses are maintained by a large community. Bonobo's team is small. Adopting the full methodology would create ongoing maintenance obligations.

### Different Agent Models
CLI-Anything targets Claude Code / Codex. Bonobo uses a custom local+remote LLM setup with different tool calling conventions. SKILL.md formats may need adaptation.

### Security
CLI-Anything's harnesses invoke real software subprocesses. Bonobo's `exec_command` already handles this with risk tiers (read/write/execute approval). Ensure any new CLI integration respects the same approval flows.

---

## 7. Conclusion

**Do not adopt CLI-Anything as a whole.** It solves a different problem — CLI *generation* for AI coding agents — than bonobo, which is a dev *agent interface* that uses tools.

**Cherry-pick:**
1. **SKILL.md pattern** — Replace static `tool-definitions.json` with discoverable, agent-readable skill definitions
2. **Use CLI-Anything CLIs externally** — Install desired harnesses (`cli-anything-blender`, etc.) and invoke via existing `exec_command` when bonobo needs to control professional software
3. **Study for deep integration** — CLI-Anything's intermediate-file generation (ODF, MLT XML) enables rendering workflows that could inspire similar bonobo capabilities

The 7-phase generation pipeline, CLI-Hub registry, and per-software harnesses are not applicable to bonobo's architecture.

---

## 8. References

- **CLI-Anything Repo:** https://github.com/HKUDS/CLI-Anything
- **CLI-Hub:** https://clianything.cc/ (`pip install cli-anything-hub`)
- **HARNESS.md (Methodology):** `cli-anything-plugin/HARNESS.md`
- **REPL Skin:** `cli-anything-plugin/repl_skin.py`
- **Skill Generation Guide:** `guides/skill-generation.md`
- **Bonobo Tool Architecture:** `server/src/tools/`, `server/src/services/tools/toolExecutor.ts`
- **CLI Tool Layer:** `server/src/services/tools/cliToolLayer.ts`
