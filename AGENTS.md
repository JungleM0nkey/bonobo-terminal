# AGENTS.md

Runtime-specific guidance for working in this repo. See `CLAUDE.md` for full architecture reference.

## Runtime & Toolchain

- **Runtime is Bun, not Node.** Tests use `bun:test`, not Jest or Vitest.
- **ESM throughout.** All imports must use `.js` extensions (e.g., `import { foo } from "./bar.js"` even though the file is `bar.ts`).
- **No linter or formatter configured.** No ESLint, Prettier, or similar — don't introduce one without asking.

## Docs Lifecycle

- Active plans/specs/roadmaps live in `docs/roadmaps/`.
- **When a roadmap is finished — all phases shipped, all checklist items resolved, or status reads "Complete" — `git mv` it to `docs/archive/`.** Don't delete it; the historical record matters.
- Reference docs (operator/dev guides) live in `docs/reference/` and stay there as long as the subject is current. Outdated reference docs go to `docs/archive/`.
- Research notes (`docs/research/`) are append-only — they capture point-in-time investigation. Don't archive them; supersede with a new note that links back.
- Update cross-references in `CLAUDE.md`, `README.md`, `CHANGELOG.md`, and any sibling docs when you move a file.
- `docs/roadmaps/` and `docs/research/` are gitignored (working content); `docs/archive/`, `docs/reference/`, `docs/api/` are tracked.

## Monorepo Structure

Two Bun workspaces defined in root `package.json`:

| Workspace | Entry | Framework |
|-----------|-------|-----------|
| `server/` | `server/src/index.ts` | Bun + Hono (backend, port 3000) |
| `src/` | `src/main.tsx` | React 19 + Mantine 8 + Vite 6 (frontend, port 5173) |

Server **runs from source** — no build step. Frontend has a Vite production build (`bun run build`).

## Commands

```bash
# Dev (both workspaces concurrently)
bun install                        # install all workspace deps
bun run dev                        # server (:3000) + client (:5173) with HMR
bun run dev:server                  # server only
bun run dev:client                  # frontend only

# Type checking (separate per workspace — no combined command)
cd server && bun run typecheck      # backend: tsc --noEmit
cd src && bun run typecheck         # frontend: tsc --noEmit

# Tests
cd server && bun test                                  # all server tests
cd server && bun test src/__tests__/config/modelPresets.test.ts  # single test file
bun run test:e2e                   # Playwright e2e (root)

# Frontend production build
bun run build                      # runs tsc -b && vite build (from src/package.json)

# Benchmarks (server only)
cd server && bun run bench
cd server && bun run bench:compare
```

## Key Conventions

**Config data pattern:** `server/data/*.json` → JSON Schema in `server/data/schemas/` → typed TS loader in `server/src/config/`. To add a config field, update all three.

**Tool registration pattern:** Each tool file in `server/src/tools/` calls `registerTool()` on import. The barrel `server/src/tools/index.ts` imports them all. Adding a new tool file? Add its import to the barrel.

**Test mirroring:** `server/src/__tests__/` mirrors the source tree. `server/src/services/chat/chatOrchestrator.ts` → `server/src/__tests__/services/chat/chatOrchestrator.test.ts`.

## @bonobo/ui Component Library

Installed from Verdaccio (`@bonobo:registry` in `.npmrc`). Lives in its own repo, not a workspace mirror.

**Live-source dev mode** (edit library source with HMR):
```bash
ln -sfn ~/bonobo-ui ~/bonobo-terminal/src/node_modules/@bonobo/ui
```

**Never use `bun link`** — it installs duplicate Vite/etc. into `src/node_modules` and breaks the workspace. Only `ln -sfn` is safe.

**Symlink gets removed on `bun install`** — When you run `bun install` (e.g., after updating a dependency), the symlink is replaced with the published version from the registry. If HMR stops working after an install, restore the symlink:
```bash
ln -sfn ~/bonobo-ui ~/bonobo-terminal/src/node_modules/@bonobo/ui
```

**`vite build` refuses if `@bonobo/ui` is symlinked** — intentional safety guard so unpublished code can't ship to production.

**`build.target = "esnext"`** is required in `src/vite.config.ts` — Module Federation runtime uses top-level await, which the default `es2020` target rejects.

## Env & Auth

- `server/.env` is gitignored. Copy from `server/.env.example` to configure.
- Auth token: `server/.auth-token` (auto-generated on first start if missing). All API/WS requests require `Authorization: Bearer <token>`.
- `.npmrc` contains the Verdaccio auth token for `@bonobo` packages.