---
id: public.guides.mcp-servers-and-skills
title: MCP servers and skills
summary: Connect MCP servers and import skills.
description: Connect MCP servers and import skills.
kind: guide
classification: public
status: published
owners:
  - product-docs
  - runtime
authorship: authored
profiles:
  - public
  - engineering
public_path: /docs/guides/mcp-servers-and-skills/
source_paths:
  - server/src/services/mcp/**
  - server/src/services/skills/**
reviewed_at: 2026-07-10
reviewed_by: legitm0nkey
review_after_days: 90
critical: false
nav:
  section: guides
  order: 50
---

Bonobo Terminal has two separate ways to extend what the assistant can do
beyond its built-in tools: connecting to MCP servers, and importing skills.

## MCP servers

MCP (Model Context Protocol) servers are external processes that expose
tools over `stdio`, `sse`, or `streamable-http` transport. Four are enabled
at boot by default, controlled by the `MCP_ENABLED_SERVERS` environment
variable:

| Server | Purpose |
| --- | --- |
| `crawl4ai` | Web scraping (the only one bundled in the Compose stack) |
| `airis` | A gateway that proxies a larger pool of external MCP servers behind three meta-tools: `airis-find`, `airis-exec`, `airis-schema` |
| `searxng` | Internet search |
| `metube` | Video downloads |

Server configuration layers four sources, highest wins:

1. Environment-variable overrides (`AIRIS_MCP_URL`, `CRAWL4AI_MCP_URL`,
   `SEARXNG_MCP_URL`)
2. A user override file (`mcp-servers.override.json`, never committed)
3. The shipped base config (`mcp-servers.json`)
4. Hardcoded fallback defaults

The model can also connect to a new MCP server mid-conversation with the
`connect_mcp_server` tool: pass a transport plus either `command`/`args`
for stdio or a `url` for SSE/streamable-http, then call `discover_tools`
to list every built-in and MCP tool currently available. Individual MCP
tools can be disabled without dropping the whole server; disabled tools
are tracked as an explicit `serverName::toolName` list.

## Skills

Skills are Markdown playbooks (`SKILL.md`, plus optional bundled scripts)
the assistant can pull into context. Bonobo Terminal scans three sources
and lets you import individual skills:

- your personal `~/.claude/skills`
- a bundled "bonobo-native" set
- installed plugins' caches

Before import, each skill is scanned for prompt-injection patterns
(phrases like "ignore previous instructions", role-flip lines, embedded
tool-call syntax) and, for bundled scripts, banned globals. Flagged skills
need explicit confirmation to import anyway.

Imported skills are embedded and stored in Qdrant. Each turn, the
retriever runs a vector search over your message (falling back to keyword
matching against skill names and descriptions) and injects the top-ranked
skill bodies into context, labeled as imported and non-authoritative.

Skills can be individually enabled or disabled. If a skill's files change
on disk after import, it's flagged for re-review and excluded from
retrieval until approved again.

For the full MCP connection lifecycle and tool-injection rules, see the
[MCP integration guide](https://github.com/legitm0nkey/bonobo-terminal/blob/main/docs/reference/mcp-integration.md)
on GitHub. For the skill-loading internals, see
[`server/src/services/skills/`](https://github.com/legitm0nkey/bonobo-terminal/blob/main/server/src/services/skills/)
in the same repo.
