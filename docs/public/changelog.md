---
id: public.changelog
title: Changelog
summary: Release notes for Bonobo Terminal.
description: Release notes for Bonobo Terminal.
kind: release
classification: public
status: published
owners:
  - product-docs
  - runtime
authorship: authored
profiles:
  - public
  - engineering
public_path: /docs/changelog/
source_paths:
  - CHANGELOG.md
reviewed_at: 2026-07-10
reviewed_by: legitm0nkey
review_after_days: 90
critical: false
nav:
  section: changelog
  order: 10
---

Bonobo Terminal is currently at **0.1.0-beta**, released 2026-05-16. Tagged
releases land on [GitHub](https://github.com/legitm0nkey/bonobo-terminal/releases);
the runtime image is published on [Docker Hub](https://hub.docker.com/r/legitm0nkey/bonobo-terminal).
For the day-to-day commit history, see the
[`main` branch commits](https://github.com/legitm0nkey/bonobo-terminal/commits/main).

## Bonobo Terminal · 0.1.0-beta

First public release. A self-hosted dev agent with chat, sandboxed shell
tools, file read/write, semantic memory, web scraping, SSH, and a 3D memory
graph. The bundle ships as four Docker containers: `bonobo-terminal`, Qdrant,
Meilisearch, and Crawl4AI. The LLM itself is not bundled; you bring one via a
remote API key or a host-side Ollama install.

## bonobo-ui-core

The React component library used inside the terminal, 116 components across
7 categories. Published on the public npm registry as
[`bonobo-ui-core`](https://github.com/JungleM0nkey/bonobo-ui), and versioned
independently of the terminal application itself.

## Status

0.1.0-beta is an early public release; expect rough edges. There are no
promises of schema stability across beta versions, so back up the `bonobo-data` and
`bonobo-conversations` volumes before upgrading. A stable schema is planned to
start at `0.3`. For current limitations, see
[Known issues](/docs/reference/known-issues/).
