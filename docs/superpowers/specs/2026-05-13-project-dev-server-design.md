# Project Dev Server — Design

**Date:** 2026-05-13
**Status:** Draft, pending implementation plan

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
  suggestedPort?: number;                    // hint for $PORT injection
  env: Record<string, string>;               // merged onto child env
  createdAt: number;
  updatedAt: number;
}
```

Schema: `run_configs(id PRIMARY KEY, project_id, name, command, framework,
suggested_port, env_json, created_at, updated_at)` with FK on `projects.id`,
cascade delete.

### Live (in-memory only)

```ts
interface RunnerHandle {
  rid: string;                               // ULID
  configId: string;
  pid: number;
  port: number;                              // host loopback port the child bound
  startedAt: number;
  status: "starting" | "running" | "exited" | "crashed";
  exitCode?: number;                         // present when status ∈ {exited, crashed}
  errorReason?: string;                      // e.g. "did-not-bind", "OOM killed (4 GiB)"
  logBuffer: LogBuffer;                      // ring, see below
  child: Subprocess;                         // Bun spawn handle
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
| `requirements.txt` + `app.py` matches `Flask(` | `flask --app app run --host 0.0.0.0 --port $PORT`, framework=`flask` |
| `pyproject.toml` mentions `fastapi` + `main.py` | `uvicorn main:app --host 0.0.0.0 --port $PORT`, framework=`fastapi` |
| `manage.py` + `django` in deps | `python manage.py runserver 0.0.0.0:$PORT`, framework=`django` |

Detection runs on project open and is debounced (300 ms) on
`projectFilesWatcher` events. Suggestions surface as "Add detected config"
chips. They only become `RunConfig` rows when the user clicks Add — never
silent persistence.

### `runnerSpawner.ts`

```ts
async function startRunner(config: RunConfig, project: Project): Promise<RunnerHandle> {
  const port = await allocatePort();         // 5170–5269; throws if exhausted
  const env = { ...process.env, ...config.env, PORT: String(port), FORCE_COLOR: "1" };
  const bwrapArgs = buildDevServerBwrap({ cwd: project.cwd });
  const child = Bun.spawn(["bwrap", ...bwrapArgs, "bash", "-lc", config.command], {
    cwd: project.cwd,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  trackPid(child.pid);
  const handle = registry.register({ configId: config.id, pid: child.pid, port, child });
  pipeToLogBuffer(child.stdout, handle, "stdout");
  pipeToLogBuffer(child.stderr, handle, "stderr");
  observeBindOnPort(child.pid, port, 10_000).then(
    ok => ok ? registry.markRunning(handle.rid)
             : (killRunner(handle), registry.markCrashed(handle.rid, "did-not-bind")),
  );
  child.exited.then(code => registry.markExited(handle.rid, code));
  return handle;
}
```

`observeBindOnPort` reuses the lsof-polling approach from
`llamaManager.probe()` (poll every 250 ms, ceiling 10 s) — trusting `$PORT`
isn't enough because some frameworks ignore it or pick an alternate port on
collision.

`stopRunner(rid)` sends `SIGTERM` to the child's process group, waits 5 s,
then `SIGKILL`. `restartRunner(rid)` is stop → start (new `rid`; old log
buffer retained in registry for 60 s for tail-viewing).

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

### `previewProxy.ts`

Hono middleware mounted at `/api/projects/:id/runners/:rid/preview/*`.

For HTTP:
- Resolve `rid` to a `RunnerHandle`; 502 if not `running`.
- Build `http://127.0.0.1:<port>/<rest>` (preserve query + body).
- Forward headers minus `host` and `authorization`.
- Stream response body back, preserving status + headers.
- **Override response headers** to set `Content-Security-Policy: sandbox
  allow-scripts allow-forms` (no `allow-same-origin`). This puts the iframe
  in an opaque origin so the dev server cannot read bonobo's localStorage,
  cookies, or `window.parent` — closing the only real security gap.

For WebSocket upgrades:
- Use Bun's `server.upgrade` on the outer socket.
- Open an inner `WebSocket('ws://127.0.0.1:<port><path>')` preserving
  subprotocols.
- Bidirectional pipe with backpressure; close one side → close the other
  (code 1011 on inner errors).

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
GET    /api/projects/:id/runners/:rid/preview/*         reverse proxy (HTTP + WS upgrade)
```

The logs SSE multiplexes two event types on one stream:
- `event: log` carrying `{ ts, stream, line }`
- `event: status` carrying `{ status, exitCode?, errorReason? }`

### Frontend

Three new components in `src/components/projects/`:

- `RunConfigsPanel.tsx` — list declared configs and detected suggestions.
  Add / Edit / Delete. Start / Stop buttons bind config → runner. Disabled
  Start when a runner already exists for that config.
- `RunnerLogView.tsx` — virtualized log list. ANSI rendered by reusing the
  terminal renderer's `glyphAtlas` (no new ANSI lib). Pause autoscroll,
  search, clear.
- `RunnerPreview.tsx` — `<iframe src="/api/projects/:id/runners/:rid/preview/">`
  with reload + open-in-new-tab. Iframe is sandboxed by the proxy's CSP
  header (no `allow-same-origin`). Banner on first runner start: "Preview
  runs your code with access to project .env files."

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

## Error handling

| Failure | Detection | Behavior |
|---|---|---|
| `bwrap` missing | spawn `ENOENT` | `crashed`, log "Sandbox unavailable: bwrap not installed". UI gates Start button on existing sandbox probe. |
| Detected command missing in sandbox PATH | exit 127 immediately | `crashed`. Log-tail scanner adds chip: "Run `bun install`?" / "Run `pip install -r requirements.txt`?" based on framework. No auto-install. |
| Port exhausted | `allocatePort` throws after trying 10 | `crashed`, message "No free preview port in 5170–5269 — stop other runners or widen range." |
| Child binds to wrong port | `observeBindOnPort` 10 s timeout | killRunner; `crashed` with `errorReason="did-not-bind"`. UI hint: "Most frameworks honor $PORT; check the start command." |
| OOM | child exited; cgroup `memory.events` polled on stop | `crashed`, `errorReason="OOM killed (4 GiB)"`. |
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

- **Iframe isolation** — proxy responses force
  `Content-Security-Policy: sandbox allow-scripts allow-forms`. Excluding
  `allow-same-origin` puts the iframe in an opaque origin, blocking access
  to bonobo's localStorage, cookies, and `window.parent`. This is the
  load-bearing mitigation for "same-origin proxy that loads untrusted code".
- **Token stripping** — proxy strips `Authorization` from forwarded
  requests so the dev server never sees the bonobo bearer token.
- **First-run notice** — UI banner before the first start in a project:
  "Preview runs your code with access to project .env files."
- **Namespace + caps** — `cap-drop ALL`, unshared user/pid/ipc/uts. Network
  intentionally shared (loopback proxy). No sudo.

## Testing

| Layer | Tests |
|---|---|
| Unit (deterministic) | `detectRunConfig` against fixture trees: bun/npm/pnpm with `dev` & `start`, flask app, fastapi, django, ambiguous (multiple lockfiles), empty (`requirements.txt` only). |
| Unit | `logBuffer` ring eviction at exact byte boundaries; subscriber fanout; truncation of 256 KB+ lines. |
| Unit | `allocatePort` under contention (parallel callers, exhaustion path). |
| Unit | `previewProxy` CSP header set on all responses (status + content-type combinations). |
| Integration (`*.test.ts`) | Spawn a trivial `bun -e 'Bun.serve({port: Number(process.env.PORT), fetch: () => new Response("ok")})'`. Assert: start → `running` within 10 s, GET preview returns "ok", DELETE → `exited`. Injected timers, no real sleeps. |
| Integration WS | Same trivial server with `Bun.serve({websocket: echo})`; assert proxy upgrade + echo. |
| Integration | Crash-policy edge: command that exits 1 in <10 s → `crashed`, no auto-restart; same command after `setTimeout(5_000)` keeps `running` then `exited`. |
| Lint | `frontendAuthHygiene.test.ts` extended to allow the new SSE endpoint in `STREAMING_FETCH_ALLOWLIST`. |
| Lint | Process-exit hygiene test asserts `runnerRegistry` shutdown handler is registered. |
| Live (`*.live.ts`) | Real `bun run dev` against `src/` of this repo (or a fixture vite project) — confirms HMR survives the proxy under WS reload. Skipped in CI; runs via `bun run test:live`. |
| E2E (Playwright) | Open ProjectDetail → Run tab → add detected config → Start → log appears within 5 s → click Preview tab → iframe loads "ok" → Stop → status flips to `exited` and the preview overlay shows "Runner stopped". |

## Open questions

None remaining — all surfaced concerns folded in.

## Out-of-scope follow-ups

- **LLM tools** (`project_run`, `project_list_runners`, `project_logs`,
  `project_stop`). Add after lifecycle is proven in UI; risk-tier =
  `execute` (require approval). Use `find_tool`/`call_tool` discovery to
  avoid bloating the default tool budget.
- **Per-runner cgroup overrides** in the Run config editor (memory cap,
  cpu quota). Default-good now; expose if users hit limits.
- **Persistence across bonobo restart** via `systemd-run --user --scope`
  detachment with PID adoption on boot — only if users actually miss it.
