# 0.1.0-beta invite templates

Three variants — pick one, personalize the first sentence per friend, swap the repo URL in.

Friends need: Linux/macOS + Docker 24+ + 5GB disk + a Hugging Face read token + at least ONE provider key (Synthetic, Anthropic, DeepInfra, or MiniMax) OR Ollama on the host. About 10 minutes from clone to first chat.

---

## Short (under 100 words)

Subject: trying bonobo terminal beta?

I've been building a self-hosted dev agent — chat + memory + scripting + web scraping, sandboxed. Built well enough that I want a few friends to try it. Docker required, BYO API key (Anthropic / Synthetic / etc.), ~10 min to set up. It's early — expect rough edges. Quickstart and known issues in the repo.

Repo: <REPO_URL>
Bugs / questions: <ISSUE_TRACKER_URL>

No promises on stability. Thanks for poking at it.

---

## Medium (~150 words, recommended)

I've been building Bonobo Terminal — a self-hosted dev agent. Chat interface backed by remote LLMs (or your own llama-server), with sandboxed shell access, file editing, semantic memory, web scraping, and SSH tooling. The point is to have something local you trust, not another cloud copilot.

It's working well enough on my desk that I want a few friends to try it. What I need from you: maybe 30 min to spin it up (Docker required), bring your own Anthropic / Synthetic / DeepInfra key, tell me what breaks.

The bundle ships a vector store, search index, and web scraper as Docker containers. The bonobo-app image itself is pre-built on Docker Hub — `docker compose up -d` pulls everything, no local build needed. Quickstart in the README, full guide in `docs/beta/getting-started.md`, current caveats in `docs/beta/known-issues.md`.

Repo: <REPO_URL>
Bugs/feedback: <ISSUE_TRACKER_URL>

It's early. No promises of stability or data preservation. Thanks!

---

## Longer (~250 words, for friends who'll want more context first)

I've been heads-down on this for a few months and it's reached a "useful on my desk every day" point. Calling it Bonobo Terminal. The pitch: an LLM-backed dev agent you self-host. Chat surface plus a real xterm; sandboxed shell tools (read/write file, exec command, exec script, run code); semantic + keyword memory; web scraping; SSH; a 3D memory graph because why not; MCP integration; a built-in OSC 633 typed-block protocol for tracking which terminal output came from which tool call.

The opinionated bits: you bring your own model via API key (Synthetic, Anthropic, DeepInfra, MiniMax all work), or run Ollama locally and bind your own. No cloud bullshit; the bundle ships as four containers (bonobo-app + Qdrant + Meilisearch + Crawl4AI) and runs entirely on your machine.

What I need: spin it up, try it for an hour, tell me what's broken. About 10 min from `git clone` to first chat. The bundle image is on Docker Hub so `docker compose up -d` pulls and runs without building.

Heads up — it's a private beta to maybe 5 friends. There ARE rough edges. `docs/beta/known-issues.md` lists what I know about (no GPU in the container, sandbox falls back to unconfined inside Docker, schema may not survive 0.1 → 0.2 unmigrated). Don't rely on it for anything stable.

Repo + quickstart: <REPO_URL>
Feedback channel: <ISSUE_TRACKER_URL>

Thanks for being on the early side.

---

## Notes on personalization

- Lead each message with one sentence that's NOT in the template — referring to something the specific friend cares about. ("Saw you mentioned wanting to try Anthropic with longer context — this would let you do that locally.") This is the difference between "mass email" and "asking a friend."
- Pick 3–5 friends. Resist the urge to expand.
- Set up the feedback channel BEFORE sending (a GitHub Discussion, a Signal group, or a Discord). Tell them in the invite where to talk back.
- A week after first invite, send a follow-up to anyone who didn't respond — once. Don't chase.
