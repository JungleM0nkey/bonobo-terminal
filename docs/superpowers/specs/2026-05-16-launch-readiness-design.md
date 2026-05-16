# Launch Readiness — Private Beta (Lightweight Compose Bundle)

**Status:** Design approved 2026-05-16. Implementation plan pending.
**Target launch:** ~2026-05-23 (5 working days).
**Audience:** ~5–15 technical friends. Self-hosted, not multi-tenant.

## Scope & success criteria

A friend can, from a clean Linux/macOS host with Docker installed, run **one
command**, paste their HF token (and optionally point at their own Ollama),
open the UI, and have a working chat + memory + scraping loop within ~10
minutes from `git clone`.

**Must work end-to-end:**

- `docker compose up -d` boots `bonobo-app` + Qdrant + Meilisearch + Crawl4AI
  cleanly on a fresh host.
- The three companion services come pre-bound via a seeded
  `capability-bindings.json` written by the container entrypoint — no
  manual binding needed for the bundled stack.
- First-run onboarding wizard (Welcome → Auth → Discover → Bind → Models →
  Done) walks the user through Ollama setup if absent.
- Chat works against a remote provider (Synthetic / Anthropic / DeepInfra)
  with no local LLM configured. Local `ik_llama.cpp` stays optional.
- Memory save/recall, web scraping, file read/write, basic terminal, OSC 633
  typed blocks all functional.
- Zero TypeScript errors. Zero failing unit tests. No crash on cold boot.
  No console spam at ERROR level.

**Explicitly NOT required for beta:**

- Local `ik_llama.cpp` inside the image (users with GPUs install on host).
- ComfyUI / video generation / MeTube.
- SmolVM/libkrun sandbox — bwrap or unconfined fallback only.
- Multi-user auth, TLS termination, external network exposure.
- Auto-updates, telemetry, cloud sync.

**Success criterion:** a friend reports "I got it running" without you on a call.

## Workstreams

Five tracks, ordered by dependency. Tracks 1 and 2 are launch-blocking
prerequisites for Track 3. Tracks 4 and 5 overlap Track 3.

### Track 1 — Stabilize (~1.5 days, highest risk)

The working tree has ~50 modified files, 13 type errors, and 74 failing unit
tests. None of the WIP ships until typecheck is clean and tests are green.

**Step 1: Fix types first (~30 min).**

1. Provider files (7) — re-add `host: ServiceHandle` and
   `binding: BindingRecord` annotations on the `client<C>` methods:
   `comfyui/provider.ts`, `crawl4ai/provider.ts`, `meilisearch/provider.ts`,
   `metube/provider.ts`, `ollama/provider.ts`, `openai-compat/provider.ts`,
   `qdrant/provider.ts`.
2. `services/hosts/__tests__/hostHealthMonitor.test.ts` and
   `hostProbeService.test.ts` — `number | undefined` mismatches in test
   setup; add `?? 0` or non-null assertions.
3. `src/components/knowledge-map/knowledgeMapData.ts:261` — `detailIcon`
   is not in `NodeOpts`. Either add the field to `@bonobo/ui` `NodeOpts`
   (if 1.6.0 already supports it via a passthrough) or drop the property
   from the call site.

**Step 2: Cluster the 74 failures by hypothesized root cause (~30 min).**

| Cluster | Tests | Likely cause |
|---|---|---|
| Install pipeline | `selectQuantPhase`, `downloadPhase`, `install_model_for_hardware` (×10), `swap_active_model`, `auto_tune_preset`, `pick_optimal_quant` | Refactor of `installModelForHardware.ts` + new `installPipelineEvents` SSE wiring. Single shared mock/fixture likely stale. |
| Download tooling | `download_file` (×5, all timing out at 1001ms), `DownloadCoordinator` size-limit | `setTimeout`/signal-handling change in `runManagedDownload` — the 1001ms suggests the test-injected 1000ms timeout fires before completion. |
| Tool executor | `toolExecutor` (×4) | Likely tied to `tool-definitions.json` edits (riskTier or annotations) that a test iterates over. |
| Hosts / metrics | `collectAllMetrics` (×2), `SSHManager` (×6) | Capabilities refactor — `getCapabilitiesRuntime()` dormant in test ctx, no `host_local` seeded. |
| Summarizer / preset | `summarizer (migrated to resolver)`, `resolvePreset` | `presetBridge` / remote-preset change. |
| Misc | `conversationArchiver` (×3), `scaffold-friendly system prompt`, one unnamed | Standalone. |

**Step 3: Fix one cluster, re-run, re-cluster (~4–6 hours).** Cascading
clusters usually collapse 5–15 failures with a single fix. Order by leverage:
hosts/metrics first (unblocks capability resolution everywhere), then install
pipeline, then download tooling.

**Step 4: WIP commit grouping (~1 hour).** Split into ~5 coherent commits:

1. `fix(types):` — type-error fixes only, no behavior change.
2. `feat(capabilities): description + iconKey in provider meta` —
   `services/capabilities/types.ts`, all `services/providers/*/provider.ts`,
   `routes/system/capabilities.ts`, onboarding `BindStep`, settings
   `CapabilityRow`, `src/components/onboarding/capabilityIcons.ts`,
   `src/types/capabilities.ts`.
3. `feat(onboarding): polish pass` — WelcomeStep bg + heading, ConfigSection
   `role=button`, DiscoverStep CSS, OnboardingFlow X-icon close button.
4. `feat(chat): ChatInstallChip + install-progress SSE forwarding` —
   `ChatInstallChip.tsx/.module.css`, `chatInstallRunsStore.ts`,
   `streamCallbacks.ts`, `ToolCallInline.tsx`, `ModelsPage.tsx`.
5. `refactor(settings): LogViewer → DiagnosticsPanel` — self-contained
   migration; verify `SettingsDrawer.tsx` wires DiagnosticsPanel.

**Hard rule:** if any cluster takes >3 hours, stop and re-evaluate — either
revert the offending refactor and ship without it, or extend the timeline.
Do not drive failure count down with `.skip`.

**Gate to leave Track 1:** `bun run typecheck` clean on `server/` and `src/`;
`cd server && bun test` reports 0 failures (skipped/todo counts unchanged
from current); all WIP either committed or reverted.

**Out of scope for Track 1:** `.live.ts` tests (gated by env), lint hygiene
allowlist, any feature work in the install pipeline beyond fixing what
regressed.

### Track 2 — Capabilities degraded path (~0.5 day)

The bundle ships without Ollama; embeddings + local summarizer must
gracefully fall back so onboarding doesn't dead-end.

- Verify cold-boot path with no `embeddings` binding: `bonobo-app` must boot,
  `/api/system` healthcheck green, no `tryGetClient` crash, no SSE breakage.
- Onboarding "Models" step must allow skip without breaking subsequent
  screens or wedging the wizard state machine.
- Memory: when no embeddings capability is bound, `save_memory` falls back to
  Meilisearch keyword indexing only; `search_memory` returns Meili results
  with a `[NO-EMBED]` tag in the result preview. No crash.
- Local summarizer: `localSummarizerService.ts` must no-op silently if local
  Ollama is unreachable — context-aging falls through to head/tail
  truncation (already implemented; verify it actually fires).
- Banner: Settings → Diagnostics shows "Embeddings disabled — install Ollama
  to enable semantic memory" when the binding is empty.

**Gate to leave Track 2:** smoke test with `docker compose up bonobo-app
qdrant meilisearch crawl4ai` (no Ollama anywhere) reaches "Done" in the
onboarding wizard, can send a chat to a remote provider, can `save_memory`
+ `search_memory` with degraded results.

### Track 3 — Bundle & packaging (~2 days; depends on 1 + 2)

**`Dockerfile` (multi-stage, repo root):**

1. `oven/bun:1.3-alpine` builder stage — copy lockfile + workspace package
   manifests, `bun install --frozen-lockfile`.
2. Build stage — copy `src/`, `shared/`, run `bun run --filter
   bonobo-terminal-client build`.
3. Runtime stage — `oven/bun:1.3-alpine` again. Install apt packages:
   `bubblewrap`, `ca-certificates`, `git` (for `clone`-based tools). Copy
   `server/`, `shared/`, built `src/dist`, a skeleton `server/data/`. Add
   non-root user `bonobo` (uid 10001). `ENTRYPOINT ["server/scripts/docker-entrypoint.sh"]`,
   `CMD ["bun", "run", "--filter", "server", "start"]`.

**`docker-compose.yml` (repo root):**

```yaml
services:
  bonobo-app:
    build: .
    ports: ["5173:5173", "3000:3000"]
    volumes:
      - bonobo-data:/app/server/data
      - bonobo-conversations:/app/server/data/conversations
      - ${HOME}/.cache/huggingface:/root/.cache/huggingface  # optional
    env_file: .env
    extra_hosts: ["host.docker.internal:host-gateway"]  # for host Ollama
    depends_on:
      qdrant: { condition: service_healthy }
      meilisearch: { condition: service_healthy }
      crawl4ai: { condition: service_healthy }
    networks: [bonobo]

  qdrant:
    image: qdrant/qdrant:v1.12.4
    volumes: [qdrant-data:/qdrant/storage]
    healthcheck:
      test: ["CMD-SHELL", "wget -qO- http://localhost:6333/healthz || exit 1"]
      interval: 5s
      timeout: 3s
      retries: 12
    networks: [bonobo]

  meilisearch:
    image: getmeili/meilisearch:v1.11
    environment:
      MEILI_NO_ANALYTICS: "true"
      MEILI_ENV: production
      MEILI_MASTER_KEY: ${MEILI_MASTER_KEY:-bonobo-dev-key-change-me}
    volumes: [meili-data:/meili_data]
    healthcheck:
      test: ["CMD", "curl", "-fsS", "http://localhost:7700/health"]
      interval: 5s
      timeout: 3s
      retries: 12
    networks: [bonobo]

  crawl4ai:
    image: unclecode/crawl4ai:0.5.x      # pin to a tag we test
    healthcheck:
      test: ["CMD", "curl", "-fsS", "http://localhost:11235/health"]
      interval: 10s
      timeout: 5s
      retries: 6
    networks: [bonobo]

volumes:
  bonobo-data:
  bonobo-conversations:
  qdrant-data:
  meili-data:

networks:
  bonobo:
```

**`server/scripts/docker-entrypoint.sh` (idempotent, runs every boot):**

1. If `/app/server/data/.auth-token` missing → generate, log to stdout once
   with a `=== BONOBO AUTH TOKEN ===` banner so `docker compose logs` can
   surface it.
2. If `/app/server/data/hosts.json` missing → seed with `host_local` +
   entries for `qdrant` (port 6333), `meilisearch` (7700), `crawl4ai`
   (11235) using compose DNS names. Optionally also seed an
   `ollama-host-bridge` entry pointing at `host.docker.internal:11434`
   when `OLLAMA_HOST_BRIDGE=1`.
3. If `/app/server/data/capability-bindings.json` missing → bind
   `vector-store` → qdrant, `text-search` → meilisearch, `web-scrape` →
   crawl4ai. Leave `chat`, `vision-input`, `video-gen`, `embeddings`
   unbound (onboarding wizard handles them).
4. `chown -R bonobo:bonobo /app/server/data` (in case of fresh volume).
5. `exec su-exec bonobo "$@"` (drops to non-root; Alpine equivalent of `gosu`).

**Sandbox decision for containers:**

`SANDBOX_BACKEND=bwrap` in the container env. SmolVM disabled (libkrun
requires `/dev/kvm`, not portable to most Docker hosts). Inside Docker,
unprivileged user namespaces may be blocked; two-tier fallback:

1. bwrap with `--unshare-all` if it works.
2. Else `runShell` runs unconfined with a one-shot warning logged at boot
   and a banner in Settings → Diagnostics. Document this in
   `known-issues.md`. Do NOT ship `--privileged` as a default.

**Sandbox tests in compose:** the entrypoint runs a one-shot bwrap probe
(`bwrap --unshare-all true`) and writes the result to
`/app/server/data/sandbox-status.json` for the UI to surface.

**`.env.example` audit:**

- Strip all LAN-specific defaults (no `melmbox`/`raidbox` IPs).
- Group into:
  - **Required for first chat:** at least one of `SYNTHETIC_API_KEY`,
    `ANTHROPIC_API_KEY`, `DEEPINFRA_API_KEY`, `MINIMAX_API_KEY` + `HF_TOKEN`.
  - **Recommended to override:** `MEILI_MASTER_KEY` (compose defaults to a
    placeholder; `.env.example` instructs `openssl rand -hex 32`).
  - **Optional integrations:** `OLLAMA_HOST_BRIDGE`, `OLLAMA_URL` override,
    `ANTHROPIC_DISABLE_CACHING`, `RESEARCH_AGENT_URL`.
- Comment every variable inline. Remove dead vars.

**`.dockerignore`:** standard Bun/Vite list — `node_modules`, `.git`,
`server/data/conversations.db*`, `server/data/.auth-token`,
`server/data/downloads/`, `src/dist`, `docs/`.

**Gate to leave Track 3:** `docker compose up -d` on the dev box boots all
four containers to `healthy`, `curl localhost:3000/api/system` returns 200,
auth token visible in `docker compose logs bonobo-app`, onboarding wizard
loads at `localhost:5173`.

### Track 4 — Docs (~1 day, parallel with Track 3)

**`README.md` rewrite (top section).** Replace the top section with the
"Run the private beta" quickstart (5 commands), preserve the rest of the
file under a "Developing on bonobo" heading.

**`docs/beta/getting-started.md`** (new, ~400–600 words):
- What's in the bundle (the 4 containers, what each does).
- Connecting Ollama on the host — install one-liner + `ollama pull granite-embedding:30m` + verification.
- Setting up a chat provider — which keys, which to choose first (Synthetic
  cheapest, Anthropic best quality).
- Memory & search — brief tour of `save_memory`/`search_memory`.
- Where your data lives — named volumes, backup, wipe.
- How to update — `docker compose pull && docker compose up -d`.

**`docs/beta/known-issues.md`** (new, ~200 words). Explicit list:
- No GPU acceleration inside the container — local llama-server install
  on host required if you want fast local inference.
- No video generation / ComfyUI.
- No SmolVM sandbox — bwrap or unconfined (with banner) in container.
- Web search assumes Crawl4AI is up; SearXNG-MCP not bundled.
- Multi-user / TLS / external exposure not designed for; run behind your
  own reverse proxy if needed.
- How to file a bug.

**`.env.example`:** see Track 3.

**`CHANGELOG.md`:** new entry `0.1.0-beta (2026-05-XX)` with a one-paragraph
summary + bulleted known-limitations list mirroring `known-issues.md`.

**Gate to leave Track 4:** a friend who has never seen the repo can read
README + getting-started.md, follow the quickstart, and reach the
onboarding wizard without IM'ing you. (Test this in Track 5.)

### Track 5 — Smoke test & beta invite (~0.5 day)

**Smoke test environment:** fresh Hetzner Cloud `cx22` (~$4/mo, Ubuntu
24.04, or equivalent). Install Docker. `git clone`. Follow README from cold.

**Acceptance criteria:**
- From `git clone` to "I sent a chat message and got a reply" in ≤15
  minutes wall-clock.
- ≤3 manual fixups (typo, missing default, bad error message). Each
  fixup committed before the next attempt.
- No log lines at ERROR level during cold boot or first chat round.
- Bwrap probe result correctly reflected in Settings → Diagnostics
  (whether it succeeded or fell back).

**On snag:**
- Cheap fix (docs typo, env var rename, missing default) → fix and re-run.
- Expensive fix (architectural, multi-day) → document in
  `known-issues.md` and ship anyway.

**Tear-down:** snapshot the cloud box for next iteration, then destroy.

**Beta invite draft (~150 words, you finalize):**

> I've been building Bonobo Terminal — a self-hosted dev agent that chats,
> searches your codebase, runs scripts in a sandbox, scrapes the web, and
> remembers what you tell it. It's working well enough on my desk that I
> want a few friends to try it.
>
> What I need from you: 30 min to spin it up (Docker required), bring your
> own Anthropic/Synthetic key, tell me what breaks. It's early — expect
> rough edges. The bundle includes a vector store, search index, and web
> scraper; you'll install Ollama on the host for embeddings (one curl).
>
> Repo: [link]. Quickstart in the README. Bugs to [link]. No promises of
> stability or data preservation. Thanks!

## Out of scope (deliberate non-goals)

- Local GPU-accelerated inference inside the container.
- ComfyUI / video / image generation containers.
- SmolVM / libkrun sandbox in the bundle.
- TLS, reverse proxy, multi-user auth — users self-host their own
  reverse proxy if they expose externally.
- Automatic model bootstrap (no first-run `ollama pull` from inside the
  app — the user runs `ollama pull` themselves; we document the commands).
- Cloud-hosted offering, telemetry, analytics, sign-up flow.
- Mobile / tablet UI.
- Migration tooling for existing dev-mode users — the dev path
  (`bun run dev`) keeps working; users who want the bundle start fresh.

## Risks & mitigations

| Risk | Likelihood | Mitigation |
|---|---|---|
| Track 1 install-pipeline cluster is deeper than a stale fixture | Medium | If >3 hours fixing, revert the install-pipeline WIP entirely and ship without it. `install_model_for_hardware` is GPU-only anyway. |
| bwrap user namespaces blocked on common Docker hosts | High | Two-tier fallback (unconfined w/ banner) documented as known issue. Acceptable for a friends-only beta. |
| First-run `huggingface` cache volume permissions | Medium | Entrypoint `chown` step + document `chmod 777` workaround. |
| Onboarding wizard wedges when companion services aren't fully healthy at boot | Medium | `depends_on` healthchecks + retry/backoff in `hostProbeService` (already implemented; verify). |
| Crawl4AI image tag instability | Low | Pin to a known-good tag, not `:latest`. |
| Friend reports a vital bug post-launch with no rollback path | Medium | Tag `0.1.0-beta` git tag at launch; document `docker compose pull` rollback by digest. |

## Timeline

| Day | Work |
|---|---|
| Mon | Track 1 — types + cluster fixes |
| Tue | Track 1 finish + commit grouping; start Track 2 |
| Wed | Track 2 finish; start Track 3 (Dockerfile + entrypoint) |
| Thu | Track 3 finish (compose + healthchecks); start Track 4 docs |
| Fri | Track 5 smoke test on fresh VM, fixups, tag `0.1.0-beta`, send invites |

If Track 1 slips into Wed, Track 5 slides to next Mon. Re-plan at end of
Tue if needed.
