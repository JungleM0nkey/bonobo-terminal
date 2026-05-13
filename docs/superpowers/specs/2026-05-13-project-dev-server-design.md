# Project Dev Server — Design

**Date:** 2026-05-13
**Status:** Draft, pending implementation plan
**Revision:** 2 (spec-panel critiques applied: iframe auth, signal propagation, bind detection, env scrubbing, cookie/CSP handling, SSE backpressure)

## Problem

Bonobo can already run one-shot scripts against a project's cwd inside the bwrap
sandbox (`POST /api/projects/:id/scripts/:scriptId/run`, capped at 2 min,
buffered output). It cannot run a long-lived dev server (`bun run dev`,
`flask run`, `next dev`, `uvicorn`) against a project's files. Users have no
way to preview a project they're editing inside the bonobo UI without dropping
to a terminal outside the app.

## Goals

- Run a long-lived dev server for any tracked project, inside the existing
  bwrap sandbox, with the project's real cwd rw-bound so HMR-driven workflows
  work end-to-end.
- Stream stdout/stderr live to the UI and retain a ring buffer so reloading
  the SPA doesn't lose context.
- Reverse-proxy the running server through the bonobo origin
  (`/api/projects/:id/runners/:rid/preview/*`) so the iframe stays inside the
  authenticated origin and WebSocket HMR works.
- Auto-detect a sensible start command from project files for the common
  frameworks (bun / npm / pnpm / flask / fastapi / django); make detection
  suggest, never persist silently.
- Allow more than one runner per project (e.g. a Flask backend + a Vite
  frontend) running concurrently.

## Non-goals

- One-shot task runners (`npm test`, `python build.py`). The existing
  `project_scripts` feature already covers these.
- Surviving a bonobo backend restart. Runners are killed when the bun server
  exits; persisted state on boot is `stopped`. Declared run configs survive.
- LLM-facing tools (`project_run`, `project_logs`). UI is the v1 surface;
  tools land in a follow-up once the lifecycle is proven.
- Production builds, container images, multi-arch builds. Dev only.
- SmolVM backend. SmolVM's virtiofs filesystem and NAT'd network are a poor
  fit for HMR + loopback proxying. Dev servers run on bwrap only.

## Architecture

```
┌──────────── Frontend (ProjectDetail.tsx) ─────────────────────┐
│  Run Configs panel │ Active Runners │ Log viewer │ Preview    │
└──────────────────────────────┬────────────────────────────────┘
                               │ HTTP + SSE + WS (same bonobo origin)
┌──────────────────────────────▼────────────────────────────────┐
│  /api/projects/:id/run-configs       CRUD declared configs    │
│  /api/projects/:id/runners           list / start / stop      │
│  /api/projects/:id/runners/:rid/logs SSE log + status stream  │
│  /api/projects/:id/runners/:rid/preview/*  reverse proxy      │
└──────────────────────────────┬────────────────────────────────┘
┌──────────────────────────────▼────────────────────────────────┐
│  services/projectRunner/                                       │
│  ├─ runnerStore.ts       SQLite: run_configs                  │
│  ├─ runnerRegistry.ts    in-mem Map<rid, RunnerHandle>        │
│  ├─ runnerSpawner.ts     bwrap + Bun.spawn + port pick        │
│  ├─ logBuffer.ts         per-runner ring (≤ 5 MB), SSE fanout │
│  ├─ detectRunConfig.ts   inspect files → suggestions          │
│  └─ previewProxy.ts      HTTP + WS upgrade to loopback        │
└──────────────────────────────┬────────────────────────────────┘
                               │ spawn child
┌──────────────────────────────▼────────────────────────────────┐
│  bwrap (new `dev_server` profile in sandboxPolicy.ts)         │
│   ├─ rw-bind project.cwd (no .env masking)                    │
│   ├─ tmpfs $HOME, rw-seeded ~/.npm ~/.bun ~/.cache/pip        │
│   ├─ cap-drop ALL, unshare user/pid/ipc/uts, network on       │
│   ├─ no wall-clock timeout, MemoryHigh=4 GiB, CPUQuota=400%   │
│   └─ exec: <cmd> with $PORT and FORCE_COLOR=1                 │
└────────────────────────────────────────────────────────────────┘
```

## Data shapes

### Declared (persisted in SQLite)

```ts
interface RunConfig {
  id: string;
  projectId: string;
  name: string;                              // user-facing label, e.g. "frontend"
  command: string;                           // shell snippet, run via `bash -lc`
  framework?: "bun" | "npm" | "pnpm" | "flask" | "fastapi" | "django" | "other";
  preferredPort?: number;                    // allocator tries this first; falls back to 5170–5269 sweep if taken
  env: Record<string, string>;               // merged on top of a curated env allowlist (see Spawner)
  createdAt: number;
  updatedAt: number;
}
```

Schema: `run_configs(id PRIMARY KEY, project_id, name, command, framework,
preferred_port, env_json, created_at, updated_at)` with FK on `projects.id`,
cascade delete.

### Live (in-memory only)

```ts
interface RunnerHandle {
  rid: string;                               // ULID
  configId: string;
  setsidPid: number;                         // host PID of `setsid bwrap …`; signal target (kill -setsidPid sends to PG)
  port: number;                              // host loopback port the child bound (verified via TCP probe)
  startedAt: number;
  status: "starting" | "running" | "exited" | "crashed";
  exitCode?: number;                         // present when status ∈ {exited, crashed}
  errorReason?: string;                      // e.g. "did-not-bind", "OOM killed (4 GiB)"
  logBuffer: LogBuffer;                      // ring, see below
  child: Subprocess;                         // Bun spawn handle for the setsid wrapper
  previewToken: string;                      // 32-byte hex; required as ?previewToken= on /preview/* requests
}
```

### Log entry

```ts
interface LogEntry {
  ts: number;                                // ms since epoch
  stream: "stdout" | "stderr";
  line: string;                              // truncated to 256 KB if longer
}
```

The log buffer stores entries in insertion order. When `sum(len(line)) > 5 MB`,
evict from the head until under cap. Subscribers get the snapshot on connect
and live updates thereafter.

## Components

### `detectRunConfig.ts`

Pure. Reads project files (via `walkProjectCwd` for the file list, then
direct `Bun.file(...).text()` for the small set we actually parse) and
returns ordered `SuggestedRunConfig[]`. Rules:

| Signal | Suggestion |
|---|---|
| `package.json` `scripts.dev` + `bun.lock` | `bun run dev`, framework=`bun` |
| `package.json` `scripts.dev` + `pnpm-lock.yaml` | `pnpm dev`, framework=`pnpm` |
| `package.json` `scripts.dev` (otherwise) | `npm run dev`, framework=`npm` |
| `package.json` `scripts.start` (no dev) | `npm start`, framework=`npm` |
| `requirements.txt` + `app.py` matches `Flask(` or imports `flask` | `flask --app app run --host 0.0.0.0 --port $PORT`, framework=`flask` |
| `pyproject.toml` mentions `fastapi` + `main.py` | `uvicorn main:app --host 0.0.0.0 --port $PORT`, framework=`fastapi` |
| `manage.py` + `django` in deps | `python manage.py runserver 0.0.0.0:$PORT`, framework=`django` |

**Precedence when multiple signals match:** lockfile-based node detections evaluate top-down (bun → pnpm → npm); first match wins so a `bun.lock` alongside `pnpm-lock.yaml` produces only the bun suggestion. Node and Python detections are independent — both may suggest in the same project (common for monorepos).

Detection runs on project open and is debounced (300 ms) on
`projectFilesWatcher` events. Suggestions surface as "Add detected config"
chips. They only become `RunConfig` rows when the user clicks Add — never
silent persistence.

### `runnerSpawner.ts`

```ts
async function startRunner(config: RunConfig, project: Project): Promise<RunnerHandle> {
  const port = await allocatePort(config.preferredPort);   // try preferred, else sweep 5170–5269
  const previewToken = randomHex(32);
  const env = buildChildEnv(config, port);                 // curated allowlist, see below
  const bwrapArgs = buildDevServerBwrap({ cwd: project.cwd });
  // `setsid` gives the bwrap-tree its own process group + session, so we can
  // signal the whole tree with `kill(-setsidPid, …)`. `exec` in the bash -lc
  // body replaces the shell with the dev-server process, so signal forwarding
  // is unambiguous even before setsid's PG kick.
  const child = Bun.spawn(
    ["setsid", "bwrap", ...bwrapArgs, "bash", "-lc", `exec ${config.command}`],
    { cwd: project.cwd, env, stdio: ["ignore", "pipe", "pipe"] },
  );
  trackPid(child.pid);                                     // setsid PID; cleanup backstop
  const handle = registry.register({
    configId: config.id, setsidPid: child.pid, port, child, previewToken,
  });
  pipeToLogBuffer(child.stdout, handle, "stdout");
  pipeToLogBuffer(child.stderr, handle, "stderr");
  observeBindOnPort(port, 10_000).then(                    // TCP probe — no PID needed
    ok => ok ? registry.markRunning(handle.rid)
             : (killRunner(handle), registry.markCrashed(handle.rid, "did-not-bind")),
  );
  child.exited.then(code => registry.markExited(handle.rid, code));
  return handle;
}
```

**Bind detection — `observeBindOnPort(port, timeoutMs)`** polls
`127.0.0.1:<port>` with a 250 ms cadence using `Bun.connect({ hostname: "127.0.0.1", port, socket: { open: () => …close }})` — a successful TCP connect within the ceiling means the dev server is listening. This avoids the PID-identity problem entirely (bwrap-unshared pid namespaces make `child.pid` the host PID of `setsid`, not the dev-server PID; lsof would resolve a different PID than what we hold).

**Env allowlist — `buildChildEnv(config, port)`** explicitly does NOT spread `process.env`. It seeds:

- `PATH`, `LANG`, `LC_ALL`, `TERM`, `TZ`, `HOME` (set to the tmpfs $HOME path), `SHELL` — system basics
- `PORT=<port>`, `FORCE_COLOR=1` — runner injection
- `config.env[…]` last (caller-controlled, may override the basics)

Specifically excluded: `AWS_*`, `GITHUB_TOKEN`, `BONOBO_*`, the bonobo `.auth-token` path, all `NODE_OPTIONS`/`BUN_INSTALL`-style override vectors except via the user's explicit config. Allowlist lives in `services/projectRunner/env.ts` as `CHILD_ENV_ALLOWLIST`.

**`stopRunner(rid)`** sends `SIGTERM` to the process group: `process.kill(-handle.setsidPid, "SIGTERM")`. The setsid wrapper guarantees the entire bwrap subtree (including the dev server inside the pid namespace) receives the signal. Waits 5 s, then `kill(-setsidPid, "SIGKILL")`. `restartRunner(rid)` is stop → start (new `rid`; old log buffer retained in registry for 60 s for tail-viewing).

cgroup limits applied via `systemd-run --user --scope` wrapping the bwrap
invocation, identical fallback chain to `runAsUser.ts`. `MemoryHigh=4 GiB`,
`CPUQuota=400%`, `TasksMax=2048` (higher than `exec_profile` because dev
servers fork heavily — node workers, python multiprocess).

### `logBuffer.ts`

Per-runner. Three operations:

- `append(entry)` — push to ring, evict head until total bytes ≤ 5 MB, fan
  out to subscribers.
- `tail(): LogEntry[]` — current snapshot for SSE-connect retain.
- `subscribe(cb)` / `unsubscribe(cb)` — for SSE route.

No disk persistence. Line splitting via streaming `readline`-style chunker
on the stdout/stderr pipe. Lines >256 KB are hard-truncated with a
`[truncated]` marker.

**SSE backpressure.** Each subscriber holds a bounded in-flight queue (default 256 entries). On `append`, fan-out tries to enqueue per-subscriber; if a subscriber's queue is full, the entry is dropped for that subscriber and a single `event: drop` frame is coalesced (with a count) before the next successful frame. Drop-frame coalescing prevents the drop marker itself from creating new backpressure. This is preferable to slowing the producer (the dev-server child) because we can never afford to block PTY-less stdout reads — that would risk hanging the child on its own pipe.

### `previewProxy.ts`

Hono middleware mounted at `/api/projects/:id/runners/:rid/preview/*`.

**Authentication.** The bonobo Bearer-token middleware does NOT cover this mount point — top-level browser navigations (which is how the iframe loads) cannot attach the `Authorization` header. Instead, the proxy validates a per-runner `previewToken` (32 bytes, hex) generated at runner start and stored on the `RunnerHandle`. Three accepted carriers, checked in order:

1. `?previewToken=<hex>` query param on the iframe `src` (host page builds it from the runner status response).
2. `Cookie: bonobo_preview_<rid>=<hex>` — set by the host page on `RunnerPreview` mount via a `POST /api/projects/:id/runners/:rid/preview/seal-cookie` (Bearer-authenticated) that responds with a `Set-Cookie` scoped `Path=/api/projects/.../preview/; HttpOnly; SameSite=Strict; Secure` and a 1-hour Max-Age. Subsequent in-iframe sub-resource loads (CSS, JS, fetch, WS) carry the cookie automatically.
3. Bearer header — for completeness so internal tests using `apiFetch` keep working.

Tokens are runner-scoped and discarded when the runner is unregistered. The query-param form leaks into Referer headers; the cookie form is the actual transport for all sub-resources after the initial frame load.

**HTTP request flow:**
- Validate `previewToken` per the carrier rules above; 401 if missing/invalid.
- Resolve `rid` to a `RunnerHandle`; 502 if status ≠ `running`.
- Build `http://127.0.0.1:<port>/<rest>` (preserve query — minus `previewToken` — and body).
- Forward request headers minus `host`, `authorization`, `cookie`, and the bonobo-specific headers. (Cookies are stripped so dev-server cookies for the bonobo origin cannot mix with bonobo's own cookies.)
- Stream response body back.
- **Strip from response:** `Set-Cookie` (so dev-server cookies don't land in the user's bonobo-origin jar — opaque-origin sandboxing prevents JS reads, but raw `Set-Cookie` headers still hit the cookie jar) and the dev server's own `Content-Security-Policy` header.
- **Force on response:** `Content-Security-Policy: sandbox allow-scripts allow-forms` (no `allow-same-origin`). This puts the iframe in an opaque origin so the dev server cannot read bonobo's localStorage, cookies, or `window.parent`. **Side effect:** apps that depend on their own CSP nonces will break inside the proxy. Document this in the UI on first preview load.

**Belt-and-suspenders on the iframe element** — `RunnerPreview.tsx` also sets the HTML `sandbox="allow-scripts allow-forms"` attribute. The server-side CSP is the load-bearing protection; the element attribute is redundancy in case a future code change drops the header.

**WebSocket upgrades:**
- Validate `previewToken` (query param accepted; cookie carrier preferred — browsers send cookies on `ws://same-origin` automatically).
- Use Bun's `server.upgrade` on the outer socket.
- Open an inner `WebSocket('ws://127.0.0.1:<port><path>')` preserving subprotocols.
- Bidirectional pipe with backpressure; close one side → close the other (code 1011 on inner errors).

### Routes (added to `routes/projects/projects.ts`)

All gated by the existing project-id guard.

```
GET    /api/projects/:id/run-configs                    list
POST   /api/projects/:id/run-configs                    add (manual or accept-detected)
PATCH  /api/projects/:id/run-configs/:cid               edit
DELETE /api/projects/:id/run-configs/:cid

GET    /api/projects/:id/run-configs/suggestions        live detection output
GET    /api/projects/:id/runners                        list live handles
POST   /api/projects/:id/runners                        { configId } → start
DELETE /api/projects/:id/runners/:rid                   stop
POST   /api/projects/:id/runners/:rid/restart
GET    /api/projects/:id/runners/:rid/logs              SSE: tail + live + status events
POST   /api/projects/:id/runners/:rid/preview/seal-cookie  set preview cookie (Bearer-auth)
GET    /api/projects/:id/runners/:rid/preview/*         reverse proxy (HTTP + WS upgrade)
```

The `seal-cookie` POST is the only preview-mount endpoint that runs under the regular Bearer-auth middleware. It responds with `Set-Cookie: bonobo_preview_<rid>=<hex>; Path=/api/projects/<id>/runners/<rid>/preview/; HttpOnly; SameSite=Strict; Secure; Max-Age=3600` and a 204. All other `/preview/*` traffic validates the `previewToken` against the cookie (or query-param fallback) instead of the Bearer header.

The logs SSE multiplexes two event types on one stream:
- `event: log` carrying `{ ts, stream, line }`
- `event: status` carrying `{ status, exitCode?, errorReason? }`

### Frontend

Three new components in `src/components/projects/`:

- `RunConfigsPanel.tsx` — list declared configs and detected suggestions.
  Add / Edit / Delete. Start / Stop buttons bind config → runner. Disabled
  Start when a runner already exists for that config.
- `RunnerLogView.tsx` — virtualized log list (react-virtuoso, already in deps). ANSI sequences parsed to React spans via `anser` (MIT, ~3 KB; new dependency added to `src/package.json`). One `<span>` per ANSI run, styled by class against the existing terminal theme tokens so palette switches apply automatically. Pause autoscroll, search, clear. (Reusing the canvas terminal renderer was considered and rejected — it's coupled to xterm-headless byte streams + glyphAtlas, neither of which match a DOM-virtualized log list.)
- `RunnerPreview.tsx` — first mounts → calls `POST /api/projects/:id/runners/:rid/preview/seal-cookie` to install the preview cookie (Bearer-authenticated, see Proxy section). Then renders `<iframe src="/api/projects/:id/runners/:rid/preview/?previewToken=<hex>" sandbox="allow-scripts allow-forms">` with reload + open-in-new-tab. Subscribes to the logs SSE for status events; when status leaves `running`, overlays a sibling div above the iframe with "Runner stopped — Start to resume." (host document, not inside the sandboxed iframe). Banner on first runner start in a project: "Preview runs your code with access to project .env files. The dev server's CSP and cookies are stripped — apps relying on custom CSP nonces won't work inside the preview."

All three slot into `ProjectDetail.tsx` as a new "Run" tab alongside
Files / Scripts.

State: a new `runnersStore.ts` (Zustand) tracks live handles keyed by
`projectId`. Subscribes to `/api/projects/:id/runners/:rid/logs` per active
runner; closes streams on unmount.

### Sandbox profile

New `dev_server` builder in `server/src/config/sandbox/builders/`
parallel to `bwrapArgsBuilder.ts`:

```ts
buildDevServerBwrap({ cwd }): string[]
// → ["--unshare-user", "--unshare-pid", "--unshare-ipc", "--unshare-uts",
//    "--die-with-parent", "--cap-drop", "ALL",
//    "--ro-bind", "/usr", "/usr",
//    "--ro-bind", "/etc", "/etc",
//    "--bind", cwd, cwd,                       // rw, .env files included
//    "--tmpfs", "/home/...",                   // fresh $HOME
//    "--bind", "~/.bun", "/home/.../.bun",     // seed package caches rw
//    "--bind", "~/.npm", "/home/.../.npm",
//    "--bind", "~/.cache/pip", "/home/.../.cache/pip",
//    "--proc", "/proc", "--dev", "/dev",
//    "--chdir", cwd]
```

Network namespace is *not* unshared so the child can bind a loopback port the
host proxy can reach. No sudo. Wrapped by `systemd-run --user --scope` with
`MemoryHigh=4G CPUQuota=400% TasksMax=2048`. Defaults centralised in
`config/sandboxPolicy.ts` under `DEV_SERVER_DEFAULTS`.

**Shared cache caveat.** `~/.bun`, `~/.npm`, and `~/.cache/pip` are rw-bound from the host so install commands inside runners reuse cached packages. Under concurrent runners, this means multiple sandboxes write to the same cache directories. npm and bun acquire file locks on cache writes (safe); pip's cache has historically had races. We accept this as a single-user-trust tradeoff. Document on the first-run banner and revisit if cache corruption shows up in practice.

**cgroup v2 assumption.** `memory.events` polling (for OOM detection) requires cgroup v2. Bonobo already targets cgroup v2 via the existing `runAsUser` path, so no new constraint — but if the host is v1, OOM detection silently falls back to "exit code 137 = OOM-suspected" heuristic in `runnerSpawner`.

## Error handling

| Failure | Detection | Behavior |
|---|---|---|
| `bwrap` missing | spawn `ENOENT` | `crashed`, log "Sandbox unavailable: bwrap not installed". UI gates Start button on existing sandbox probe. |
| Detected command missing in sandbox PATH | exit 127 immediately | `crashed`. Log-tail scanner adds chip: "Run `bun install`?" / "Run `pip install -r requirements.txt`?" based on framework. No auto-install. |
| Port exhausted | `allocatePort` throws after trying 10 | `crashed`, message "No free preview port in 5170–5269 — stop other runners or widen range." |
| Child binds to wrong port | `observeBindOnPort` 10 s timeout | killRunner; `crashed` with `errorReason="did-not-bind"`. UI hint: "Most frameworks honor $PORT; check the start command." |
| OOM | cgroup v2 `memory.events` polled on stop (or exit-code-137 heuristic on v1) | `crashed`, `errorReason="OOM killed (4 GiB)"`. |
| Missing or stale `previewToken` on `/preview/*` | proxy validation fails | 401 with `{ error: "preview token missing or expired" }`. Host page detects and re-runs `seal-cookie`. |
| Slow SSE subscriber (full in-flight queue) | per-subscriber queue depth exceeds 256 | drop frames for that subscriber; emit coalesced `event: drop` with count when the queue drains. Other subscribers unaffected. |
| Crash <10 s from start | exit code !=0 within 10 s of `running` | `crashed`. **No auto-restart** — different from `llamaManager` because dev-server crashes are usually legitimate code errors. Manual Restart button only. |
| Exit ≥10 s from start | child exited | `exited` (not `crashed`). Clean — config still selectable for restart. |
| SSE subscriber disconnects | `req.signal.onabort` | unsubscribe; ring buffer continues for other subscribers. |
| Proxy target refused | runner not `running` | 502 with JSON `{ error: "runner not running", status }`. The host-frame `RunnerPreview` component subscribes to the runner's status SSE; when status leaves `running` it overlays a sibling div (z-index above the iframe) with "Runner stopped — Start to resume." The overlay lives in the host document, not inside the sandboxed iframe. |
| WS inner closes | inner `close`/`error` | close outer with 1011; Vite/Next clients auto-reconnect. |
| Backend crash | parent dies | bwrap `--die-with-parent` reaps children. `pidTracker` is the backstop. On boot, registry starts empty. |
| RunConfig drift (package.json edits) | watcher event | suggestions refreshed; persisted configs untouched. UI shows "package.json changed — review suggestions." |
| Duplicate start for same config | second POST while first runner is starting/running | `409 Conflict`. One runner per config; multiple **different** configs may run concurrently. |
| Concurrent-runner cap reached (default 8) | `registry.register` rejects | `429`. Configurable in `limits.json`. |

## Security

- **Preview auth (per-runner token)** — `/preview/*` does not use the bonobo Bearer token. Instead each runner gets a 32-byte hex `previewToken` carried via a path-scoped `HttpOnly; SameSite=Strict; Secure` cookie (installed by an authenticated `seal-cookie` POST on `RunnerPreview` mount). Query-param fallback is accepted for the initial iframe `src=`. Tokens are runner-lifetime — discarded when the runner is unregistered. Compromised cookie scope = one runner, one hour max.
- **Iframe isolation (defense in depth)** — proxy responses force `Content-Security-Policy: sandbox allow-scripts allow-forms`. Excluding `allow-same-origin` puts the iframe in an opaque origin, blocking access to bonobo's localStorage, cookies, and `window.parent`. The iframe element also carries `sandbox="allow-scripts allow-forms"` as a redundancy.
- **Token stripping (outbound)** — proxy strips `Authorization`, the bonobo `.auth-token`, and inbound `Cookie` headers from forwarded requests so the dev server never sees bonobo session material.
- **Cookie stripping (inbound)** — proxy strips `Set-Cookie` from dev-server responses so dev-server cookies cannot land in the user's bonobo-origin jar (opaque-origin sandboxing prevents JS reads, but raw `Set-Cookie` headers still hit the jar without this strip).
- **CSP override (acknowledged side effect)** — the dev server's own `Content-Security-Policy` header is stripped in favor of bonobo's sandbox CSP. Apps relying on custom CSP nonces won't work inside the preview. Surfaced as a one-line banner on first preview load.
- **Env scrubbing** — the child env is built from a curated allowlist (`CHILD_ENV_ALLOWLIST` in `env.ts`). Bonobo's own secrets (`BONOBO_*`, `.auth-token` path, cloud creds in `process.env`) never leak into the sandbox. Project-declared `config.env` overrides the allowlist defaults but cannot reintroduce host secrets unless the user types them explicitly.
- **First-run notice** — UI banner before the first start in a project: "Preview runs your code with access to project .env files. CSP and cookies are stripped — custom-CSP apps may misbehave."
- **Namespace + caps** — `cap-drop ALL`, unshared user/pid/ipc/uts. Network intentionally shared (loopback proxy). No sudo.

## Testing

| Layer | Tests |
|---|---|
| Unit (deterministic) | `detectRunConfig` against fixture trees: bun/npm/pnpm with `dev` & `start`, flask app, fastapi, django, ambiguous (multiple lockfiles), empty (`requirements.txt` only). |
| Unit | `logBuffer` ring eviction at exact byte boundaries; subscriber fanout; truncation of 256 KB+ lines. |
| Unit | `allocatePort` under contention (parallel callers, exhaustion path). |
| Unit | `previewProxy` CSP header set on all responses (status + content-type combinations); `Set-Cookie` and upstream `Content-Security-Policy` stripped on every response. |
| Unit | `previewProxy` auth: missing/invalid `previewToken` → 401; cookie carrier works; query-param carrier works; expired token (post-unregister) → 401. |
| Unit | `buildChildEnv` excludes `BONOBO_*`, `AWS_*`, `GITHUB_TOKEN`, `.auth-token` from `process.env`; includes the allowlist; `config.env` overrides allowlist defaults. |
| Unit | Signal propagation: spawn a fixture command that ignores SIGINT but honors SIGTERM via `trap`; assert `stopRunner` delivers SIGTERM to the dev-server process (verified by exit code in the test fixture) — not just to `setsid`. |
| Unit | `logBuffer` SSE backpressure: slow subscriber's queue overflows → frames dropped → coalesced `event: drop` emitted with correct count once it drains. |
| Integration (`*.test.ts`) | Spawn a trivial `bun -e 'Bun.serve({port: Number(process.env.PORT), fetch: () => new Response("ok")})'`. Assert: start → `running` within 10 s, GET preview returns "ok", DELETE → `exited`. Injected timers, no real sleeps. |
| Integration WS | Same trivial server with `Bun.serve({websocket: echo})`; assert proxy upgrade + echo. |
| Integration | Crash-policy edge: command that exits 1 in <10 s → `crashed`, no auto-restart; same command after `setTimeout(5_000)` keeps `running` then `exited`. |
| Lint | `frontendAuthHygiene.test.ts` extended to allow the new SSE endpoint in `STREAMING_FETCH_ALLOWLIST`. |
| Lint | Process-exit hygiene test asserts `runnerRegistry` shutdown handler is registered. |
| Live (`*.live.ts`) | Real `bun run dev` against `src/` of this repo (or a fixture vite project) — confirms HMR survives the proxy under WS reload. Skipped in CI; runs via `bun run test:live`. |
| E2E (Playwright) | Open ProjectDetail → Run tab → add detected config → Start → log appears within 5 s → click Preview tab → `seal-cookie` request succeeds → iframe loads "ok" → Stop → status flips to `exited` and the preview overlay shows "Runner stopped". |
| E2E | Concurrent runners: start two distinct configs in the same project; both reach `running`; logs and previews are isolated per `rid`; stopping one leaves the other untouched. |

## Open questions

None remaining — all surfaced concerns folded in (including spec-panel critiques applied in revision 2: iframe auth via per-runner cookie+token, setsid-based signal propagation, TCP-probe bind detection, env allowlist, cookie & upstream-CSP stripping, SSE backpressure, ANSI-rendering primitive chosen).

## Out-of-scope follow-ups

- **LLM tools** (`project_run`, `project_list_runners`, `project_logs`,
  `project_stop`). Add after lifecycle is proven in UI; risk-tier =
  `execute` (require approval). Use `find_tool`/`call_tool` discovery to
  avoid bloating the default tool budget.
- **Per-runner cgroup overrides** in the Run config editor (memory cap,
  cpu quota). Default-good now; expose if users hit limits.
- **Persistence across bonobo restart** via `systemd-run --user --scope`
  detachment with PID adoption on boot — only if users actually miss it.
