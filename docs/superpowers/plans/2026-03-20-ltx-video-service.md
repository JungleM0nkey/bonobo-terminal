# LTX-2.3 Image-to-Video Service Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enable image-to-video generation from bonobo-terminal via LTX-2.3 running as an on-demand Docker service on melmbox.

**Architecture:** A FastAPI server wrapping `ltx-pipelines` runs in a Docker container on melmbox (192.168.30.50). A new `ltxService.ts` lifecycle manager starts/stops the container on demand via SSH. A new `generate_video` built-in tool orchestrates the flow: start container → upload image → generate → download result.

**Tech Stack:** Python 3.12 / FastAPI / ltx-pipelines (melmbox), TypeScript / Bun (bonobo-terminal)

**Spec:** `docs/superpowers/specs/2026-03-20-ltx-video-service-design.md`

---

## File Map

### New Files (bonobo-terminal)

| File | Responsibility |
|------|----------------|
| `server/src/services/ltxService.ts` | Container lifecycle: state machine, operation lock, SSH start/stop, VRAM pre-flight, idle timer, startup probe |
| `server/src/tools/generateVideo.ts` | Tool handler: validate input, call ltxService, upload image, poll job, download result |

### Modified Files (bonobo-terminal)

| File | Change |
|------|--------|
| `server/src/config/toolDefinitions.ts` | Add `VIDEO_TOOLS` export |
| `server/src/services/toolRouter.ts` | Add video keyword trigger, import `VIDEO_TOOLS` |
| `server/src/services/commandRisk.ts` | Add `generate_video: "execute"` to `RISK_TIERS` |
| `server/src/tools/index.ts` | Add `import "./generateVideo.js"` |
| `server/src/config/networkRegistry.ts` | Add LTX-Video service to melmbox |
| `server/src/services/toolExecutor.ts` | Extend `ToolContext` with optional `onProgress` callback and `signal` |
| `server/src/services/chatOrchestrator.ts` | Pass `onProgress` callback and `AbortSignal` to `executeTool` for long-running tools |

### New Files (melmbox — `/mnt/fast/ltx-video-server/`)

| File | Responsibility |
|------|----------------|
| `Dockerfile` | CUDA + Python + ltx-pipelines + FastAPI |
| `docker-compose.yml` | Service definition with GPU reservation |
| `server.py` | FastAPI app: upload, generate, status, cancel, health, file serving, idle timeout |
| `requirements.txt` | Python dependencies |
| `.env` | Auth token |

---

## Task 1: Melmbox — Docker Service Setup

**Files:**
- Create: `/mnt/fast/ltx-video-server/requirements.txt`
- Create: `/mnt/fast/ltx-video-server/Dockerfile`
- Create: `/mnt/fast/ltx-video-server/docker-compose.yml`
- Create: `/mnt/fast/ltx-video-server/.env`

All files are created on melmbox via SSH.

- [ ] **Step 1: Create directory and requirements.txt**

```bash
ssh melmbox "mkdir -p /mnt/fast/ltx-video-server /mnt/fast/ltx-models /mnt/fast/ltx-outputs"
```

Write `requirements.txt` via SSH:
```
fastapi>=0.115.0
uvicorn[standard]>=0.32.0
python-multipart>=0.0.9
ltx-pipelines
```

- [ ] **Step 2: Create Dockerfile**

```dockerfile
FROM nvidia/cuda:12.7.1-runtime-ubuntu24.04

RUN apt-get update && apt-get install -y --no-install-recommends \
    python3.12 python3.12-venv python3-pip curl && \
    rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY requirements.txt .
RUN pip install --break-system-packages --no-cache-dir -r requirements.txt

COPY server.py .

ENV PYTHONUNBUFFERED=1
EXPOSE 8190

CMD ["python3", "-m", "uvicorn", "server:app", "--host", "0.0.0.0", "--port", "8190"]
```

- [ ] **Step 3: Create docker-compose.yml**

```yaml
services:
  ltx-video:
    build: .
    ports:
      - "8190:8190"
    volumes:
      - /mnt/fast/ltx-models:/models
      - /mnt/fast/ltx-outputs:/outputs
    deploy:
      resources:
        reservations:
          devices:
            - driver: nvidia
              count: 1
              capabilities: [gpu]
    environment:
      - CUDA_VISIBLE_DEVICES=0
      - LTX_AUTH_TOKEN=${LTX_AUTH_TOKEN}
      - LTX_IDLE_TIMEOUT=600
    healthcheck:
      test: ["CMD", "curl", "-sf", "http://localhost:8190/health"]
      interval: 10s
      timeout: 5s
      retries: 3
      start_period: 120s
    restart: "no"
```

- [ ] **Step 4: Generate auth token and create .env**

```bash
ssh melmbox "echo 'LTX_AUTH_TOKEN='$(openssl rand -hex 32) > /mnt/fast/ltx-video-server/.env && cat /mnt/fast/ltx-video-server/.env"
```

Save the token value — it will also be needed on the bonobo-terminal side.

- [ ] **Step 5: Verify files exist**

```bash
ssh melmbox "ls -la /mnt/fast/ltx-video-server/"
```

Expected: `Dockerfile`, `docker-compose.yml`, `requirements.txt`, `.env`

---

## Task 2: Melmbox — FastAPI Server (`server.py`)

**Files:**
- Create: `/mnt/fast/ltx-video-server/server.py`

This is the core FastAPI application. It is a single file (~300 lines) implementing all endpoints from the spec.

- [ ] **Step 1: Write `server.py` with auth middleware, health endpoint, and idle timeout**

The server has these components:
- Bearer token auth dependency (reads `LTX_AUTH_TOKEN` env var). **`/health` is exempt from auth** — this is required by the Docker healthcheck (plain `curl`) and the bonobo-terminal startup probe.
- `/health` endpoint returning status, model info, uptime, jobs_completed
- Server-side idle timeout: background thread checks every 60s if last request was >600s ago, calls `sys.exit(0)`
- JSON structured logging to stdout

- [ ] **Step 2: Add `/upload` endpoint**

- Accept multipart file upload (image/png, image/jpeg, image/webp)
- Validate magic bytes match content type
- Max 10MB file size
- Max 10 pending input images (count files matching `input_*` in `/outputs/`)
- Save with UUID prefix to `/outputs/input_{uuid}.{ext}`
- Return `{ "path": "/outputs/input_{uuid}.{ext}" }`

- [ ] **Step 3: Add `/generate` endpoint with background thread**

- Pydantic model for request body with resolution/duration presets, seed, fps, audio
- Validate resolution (preset or custom WxH, multiples of 32, 256-1280)
- Validate duration (preset or numeric string, 1.0-10.0)
- Acquire threading.Lock — return 429 if already busy
- Generate job_id (UUID)
- Start background thread that:
  - Lazy-loads LTX pipeline on first call (update health status to `loading` → `ready`)
  - Runs image-to-video pipeline with progress callback updating shared dict
  - On completion: saves MP4 to `/outputs/{job_id}.mp4`, updates status to `completed` with seed, resolution, generation time, output size
  - On failure: updates status to `failed` with error message
  - Cleans up input image after job completes
- Return 202 with `{ "job_id": "...", "estimated_seconds": ... }`

- [ ] **Step 4: Add `/status/{job_id}` endpoint**

- Return job status from shared dict
- Statuses: `loading`, `running`, `completed`, `failed`
- Include progress, eta_seconds for running jobs
- Include seed, resolution, generation_time_seconds, output_size_bytes for completed jobs

- [ ] **Step 5: Add `DELETE /jobs/{job_id}` cancel endpoint**

- Set a cancellation flag on the job dict
- The generation thread checks this flag between denoising steps
- Return 200 if cancelled, 404 if not found, 409 if already completed/failed

- [ ] **Step 6: Add `/outputs/{filename}` file serving endpoint**

- Validate filename has no path traversal (`../`)
- Serve file from `/outputs/` directory
- Support `Range` headers via `FileResponse`

- [ ] **Step 7: Add hourly cleanup background task**

- Delete output files (`*.mp4`) older than 24 hours from `/outputs/`
- Run every 3600 seconds in a background thread

- [ ] **Step 8: Upload `server.py` to melmbox**

```bash
scp server.py melmbox:/mnt/fast/ltx-video-server/server.py
```

- [ ] **Step 9: Build the Docker image (do NOT start it yet)**

```bash
ssh melmbox "cd /mnt/fast/ltx-video-server && docker compose build"
```

This verifies the Dockerfile and installs dependencies. The container will be started on-demand by ltxService.

---

## Task 3: Model Files — Download to Melmbox

**Files:**
- Download to: `/mnt/fast/ltx-models/` on melmbox

- [ ] **Step 1: Check HuggingFace for exact model files and sizes**

SSH into melmbox and use `huggingface-cli` or `curl` to list the exact files in:
- `unsloth/LTX-2.3-GGUF` (for Q4_K_M GGUF)
- `Lightricks/LTX-2.3` (for text encoder, VAEs, text projection)

Document the exact filenames and sizes.

- [ ] **Step 2: Download model files**

```bash
ssh melmbox "cd /mnt/fast/ltx-models && huggingface-cli download unsloth/LTX-2.3-GGUF --include '*Q4_K_M*' --local-dir ."
```

Repeat for text encoder, VAE, and text projection files from `Lightricks/LTX-2.3`.

- [ ] **Step 3: Verify model files**

```bash
ssh melmbox "ls -lh /mnt/fast/ltx-models/"
```

Document actual sizes for the spec update.

- [ ] **Step 4: Update spec with actual file sizes**

Edit `docs/superpowers/specs/2026-03-20-ltx-video-service-design.md` to replace TBD sizes with actual values.

---

## Task 4: Bonobo-Terminal — Tool Definition and Routing

**Files:**
- Modify: `server/src/config/toolDefinitions.ts`
- Modify: `server/src/services/toolRouter.ts`
- Modify: `server/src/services/commandRisk.ts`
- Modify: `server/src/config/networkRegistry.ts`

These are small, declarative changes to existing files.

- [ ] **Step 1: Add `VIDEO_TOOLS` to `toolDefinitions.ts`**

Add after the existing tool group exports (after `LLAMA_UPDATE_TOOLS`):

```typescript
export const VIDEO_TOOLS: ToolDefinition[] = [
  {
    name: "generate_video",
    description:
      "Generate a video from a local image file using LTX-2.3. " +
      "Cold start takes 30-60s on first call. Generation takes 1-3 minutes depending on resolution. " +
      "The tool blocks until the video is downloaded locally. " +
      "Requires an absolute local file path to a source image (png, jpg, webp). " +
      "If the user provides a URL, download the image first with exec_command.",
    parameters: {
      type: "object",
      properties: {
        image_path: {
          type: "string",
          description: "Absolute local file path to source image (png, jpg, webp)",
        },
        prompt: {
          type: "string",
          description: "Text prompt describing desired motion and action",
        },
        resolution: {
          type: "string",
          enum: ["sd", "sd-portrait", "hd", "hd-portrait", "fullhd", "square"],
          description:
            "Resolution preset (default: hd). sd=512x288, hd=960x544, fullhd=1280x720, square=544x544. Portrait variants swap width/height.",
        },
        duration: {
          type: "string",
          enum: ["short", "medium", "long"],
          description: "Duration preset (default: medium). short=3s, medium=5s, long=8s.",
        },
        seed: {
          type: "integer",
          description: "Random seed for reproducibility (omit for random)",
        },
        audio: {
          type: "boolean",
          description: "Generate synchronized audio (default: true)",
        },
      },
      required: ["image_path", "prompt"],
    },
    riskTier: "execute",
  },
];
```

- [ ] **Step 2: Add video trigger to `toolRouter.ts`**

Add import at top:
```typescript
import { VIDEO_TOOLS } from "../config/toolDefinitions.js";
```

Add to re-exports:
```typescript
export { VIDEO_TOOLS } from "../config/toolDefinitions.js";
```

Add to `TOOL_TRIGGERS` array (after the `llama-update` entry):
```typescript
{
  label: "video",
  pattern: /\b(generate.*video|make.*video|create.*video|image.?to.?video|ltx|animate.*(?:image|photo|picture|screenshot)|video.*from.*(?:image|photo)|turn.*(?:into|to).*video)\b/i,
  tools: VIDEO_TOOLS,
},
```

- [ ] **Step 3: Add risk tier to `commandRisk.ts`**

Add to the `RISK_TIERS` record (after `batch_commands: "execute"`):
```typescript
generate_video: "execute",
```

- [ ] **Step 4: Add LTX-Video to `networkRegistry.ts`**

Add to melmbox's `services` array:
```typescript
{ name: "LTX-Video", port: 8190, healthPath: "/health" },
```

- [ ] **Step 5: Verify TypeScript compiles**

```bash
cd server && ./node_modules/.bin/tsc --noEmit
```

Expected: no errors.

- [ ] **Step 6: Commit**

```bash
git add server/src/config/toolDefinitions.ts server/src/services/toolRouter.ts server/src/services/commandRisk.ts server/src/config/networkRegistry.ts
git commit -m "feat(tools): add generate_video tool definition and routing"
```

---

## Task 5: Bonobo-Terminal — Lifecycle Manager (`ltxService.ts`)

**Files:**
- Create: `server/src/services/ltxService.ts`

This is the most complex new file. It manages the Docker container lifecycle on melmbox via SSH.

**Reference files to read before implementing:**
- `server/src/services/llamaManager.ts` lines 90-150 (state, _opLock pattern)
- `server/src/services/llamaManager.ts` lines 320-355 (`withLock()` implementation)
- `server/src/services/llamaHealthMonitor.ts` (for `markChunkReceived` import path)

- [ ] **Step 1: Create `ltxService.ts` with types, state, and constants**

```typescript
import { createLogger } from "../utils/logger.js";
import { llamaManager } from "./llamaManager.js";

const log = createLogger("ltx-service");

const LTX_HOST = "192.168.30.50";
const LTX_PORT = 8190;
const LTX_BASE_URL = `http://${LTX_HOST}:${LTX_PORT}`;
const MELMBOX_SSH = "melmbox";
const LTX_DIR = "/mnt/fast/ltx-video-server";
const IDLE_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes
const HEALTH_POLL_INTERVAL_MS = 3000;
const HEALTH_POLL_TIMEOUT_MS = 120_000; // 120 seconds
const SSH_CONNECT_TIMEOUT = 10; // seconds
const SSH_PROCESS_TIMEOUT_MS = 30_000; // 30 seconds
const MAX_FAILURES = 3;
const FAILURE_WINDOW_MS = 5 * 60 * 1000; // 5 minutes
const VRAM_THRESHOLD_MB = 4096;
const VRAM_MAX_AFTER_UNLOAD_MB = 6144;
const OLLAMA_PORT = 11434;

type LtxState = "idle" | "starting" | "ready" | "busy" | "stopping" | "error";

class LtxService {
  private _state: LtxState = "idle";
  private _opLock: Promise<void> = Promise.resolve();
  private _idleTimer: ReturnType<typeof setTimeout> | null = null;
  private _failures: number[] = []; // timestamps of recent failures
  private _errorCooldownUntil = 0;

  get state(): LtxState { return this._state; }
  get baseUrl(): string { return LTX_BASE_URL; }

  /** Adopt a running container discovered by startup probe. */
  adopt(state: "ready" | "busy"): void {
    this._state = state;
    this.scheduleShutdown();
  }
}

export const ltxService = new LtxService();
```

- [ ] **Step 2: Add `withLock()` method**

Copy the pattern from `llamaManager.ts` lines 327-350. Simplified version without the force-error-on-timeout (just reject):

```typescript
private withLock<T>(label: string, fn: () => Promise<T>, timeoutMs = 150_000): Promise<T> {
  const prev = this._opLock;
  let resolve!: () => void;
  this._opLock = new Promise<void>((r) => { resolve = r; });

  return prev.catch(() => {}).then(async () => {
    log.info(`lock acquired: ${label}`);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = await Promise.race([
        fn(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`Operation "${label}" timed out after ${timeoutMs}ms`)),
            timeoutMs,
          );
        }),
      ]);
      clearTimeout(timer);
      return result;
    } finally {
      clearTimeout(timer);
      resolve();
      log.info(`lock released: ${label}`);
    }
  });
}
```

- [ ] **Step 3: Add SSH helper method**

```typescript
private async sshExec(command: string): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const proc = Bun.spawn(
    ["ssh", "-o", `ConnectTimeout=${SSH_CONNECT_TIMEOUT}`, "-o", "BatchMode=yes", MELMBOX_SSH, command],
    { stdout: "pipe", stderr: "pipe" },
  );

  const timeout = setTimeout(() => proc.kill(), SSH_PROCESS_TIMEOUT_MS);
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  const exitCode = await proc.exited;
  clearTimeout(timeout);

  return { stdout: stdout.trim(), stderr: stderr.trim(), exitCode };
}
```

- [ ] **Step 4: Add `checkHealth()` method**

```typescript
async checkHealth(): Promise<{ status: string } | null> {
  try {
    const resp = await fetch(`${LTX_BASE_URL}/health`, {
      signal: AbortSignal.timeout(5000),
    });
    if (!resp.ok) return null;
    return await resp.json() as { status: string };
  } catch {
    return null;
  }
}
```

- [ ] **Step 5: Add VRAM pre-flight check method**

```typescript
private async checkVram(): Promise<void> {
  const { stdout, exitCode } = await this.sshExec(
    "nvidia-smi --query-gpu=memory.used --format=csv,noheader,nounits"
  );
  if (exitCode !== 0) {
    log.warn("Failed to query VRAM via nvidia-smi, proceeding anyway");
    return;
  }

  const vramUsed = parseInt(stdout, 10);
  if (isNaN(vramUsed) || vramUsed <= VRAM_THRESHOLD_MB) return;

  log.info(`VRAM used: ${vramUsed}MB > ${VRAM_THRESHOLD_MB}MB, attempting Ollama unload`);

  // Try to unload Ollama models
  try {
    // First get loaded models
    const modelsResp = await fetch(`http://${LTX_HOST}:${OLLAMA_PORT}/api/ps`, {
      signal: AbortSignal.timeout(5000),
    });
    if (modelsResp.ok) {
      const data = await modelsResp.json() as { models?: Array<{ name: string }> };
      for (const model of data.models ?? []) {
        log.info(`Unloading Ollama model: ${model.name}`);
        await fetch(`http://${LTX_HOST}:${OLLAMA_PORT}/api/generate`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ model: model.name, keep_alive: 0 }),
          signal: AbortSignal.timeout(10_000),
        }).catch(() => {});
      }
    }
  } catch {
    log.warn("Failed to unload Ollama models");
  }

  // Wait for VRAM release
  await new Promise((r) => setTimeout(r, 5000));

  // Re-check
  const recheck = await this.sshExec(
    "nvidia-smi --query-gpu=memory.used --format=csv,noheader,nounits"
  );
  const recheckVram = parseInt(recheck.stdout, 10);
  if (!isNaN(recheckVram) && recheckVram > VRAM_MAX_AFTER_UNLOAD_MB) {
    throw new Error(
      `GPU memory unavailable — ${recheckVram}MB in use after unload attempt. ` +
      `Free GPU memory on melmbox and retry.`
    );
  }
}
```

- [ ] **Step 6: Add `ensureRunning()` method**

```typescript
async ensureRunning(signal?: AbortSignal): Promise<void> {
  return this.withLock("ensureRunning", async () => {
    // Already running?
    if (this._state === "ready" || this._state === "busy") return;

    // Error cooldown?
    if (this._state === "error") {
      if (Date.now() < this._errorCooldownUntil) {
        throw new Error("LTX container failed to start (3 attempts). Retry in 5 minutes.");
      }
      // Cooldown expired, reset
      this._failures = [];
    }

    // If stopping, wait for it
    if (this._state === "stopping") {
      const start = Date.now();
      while (this._state === "stopping" && Date.now() - start < 10_000) {
        await new Promise((r) => setTimeout(r, 500));
      }
    }

    this._state = "starting";
    log.info("Starting LTX container...");

    try {
      // VRAM pre-flight
      await this.checkVram();

      // Start container via SSH
      const { exitCode, stderr } = await this.sshExec(
        `cd ${LTX_DIR} && docker compose up -d`
      );

      if (exitCode === 255) {
        throw new Error(`Cannot connect to melmbox via SSH — check SSH key configuration. ${stderr}`);
      }
      if (exitCode !== 0) {
        throw new Error(`Failed to start LTX container: ${stderr}`);
      }

      // Poll health
      const deadline = Date.now() + HEALTH_POLL_TIMEOUT_MS;
      while (Date.now() < deadline) {
        if (signal?.aborted) throw new Error("Video generation was cancelled");

        const health = await this.checkHealth();
        llamaManager.markChunkReceived();

        if (health?.status === "ready") {
          this._state = "ready";
          log.info("LTX container is ready");
          return;
        }
        if (health?.status === "error") {
          throw new Error("LTX model failed to load — check container logs");
        }

        await new Promise((r) => setTimeout(r, HEALTH_POLL_INTERVAL_MS));
      }

      throw new Error("LTX model loading timed out after 120 seconds");
    } catch (err) {
      this._state = "idle";
      this.recordFailure();
      throw err;
    }
  });
}

private recordFailure(): void {
  const now = Date.now();
  this._failures.push(now);
  this._failures = this._failures.filter((t) => now - t < FAILURE_WINDOW_MS);
  if (this._failures.length >= MAX_FAILURES) {
    this._state = "error";
    this._errorCooldownUntil = now + FAILURE_WINDOW_MS;
    log.error(`${MAX_FAILURES} failures in ${FAILURE_WINDOW_MS / 1000}s — entering error state`);
  }
}
```

- [ ] **Step 7: Add `scheduleShutdown()` and `shutdown()` methods**

```typescript
scheduleShutdown(): void {
  if (this._idleTimer) clearTimeout(this._idleTimer);
  this._idleTimer = setTimeout(() => {
    this.shutdown().catch((err) => {
      log.warn(`Idle shutdown failed: ${err.message}`);
    });
  }, IDLE_TIMEOUT_MS);
}

async shutdown(): Promise<void> {
  return this.withLock("shutdown", async () => {
    if (this._state === "idle" || this._state === "stopping") return;

    this._state = "stopping";
    if (this._idleTimer) {
      clearTimeout(this._idleTimer);
      this._idleTimer = null;
    }

    log.info("Stopping LTX container...");
    const { exitCode, stderr } = await this.sshExec(
      `cd ${LTX_DIR} && docker compose down`
    );

    if (exitCode !== 0) {
      log.warn(`docker compose down failed (exit ${exitCode}): ${stderr}`);
    }

    this._state = "idle";
    log.info("LTX container stopped");
  });
}
```

- [ ] **Step 8: Add startup probe (runs on module load)**

```typescript
// At bottom of file, after class definition:
// Startup probe: check if container is already running (handles server restart)
ltxService.checkHealth().then((health) => {
  if (health?.status === "ready" || health?.status === "busy") {
    log.info("Adopted running LTX container");
    ltxService.adopt(health.status === "busy" ? "busy" : "ready");
  }
}).catch(() => {
  // Container not running, that's fine
});
```

- [ ] **Step 9: Verify TypeScript compiles**

```bash
cd server && ./node_modules/.bin/tsc --noEmit
```

- [ ] **Step 10: Commit**

```bash
git add server/src/services/ltxService.ts
git commit -m "feat(ltx): add lifecycle manager for on-demand LTX container"
```

---

## Task 6: Bonobo-Terminal — Progress Callback Extension

**Files:**
- Modify: `server/src/services/toolExecutor.ts`
- Modify: `server/src/services/chatOrchestrator.ts`

The `ToolContext` currently only has `convId` and `cwd`. The `generate_video` tool needs to emit progress SSE events during its long polling loop. We extend `ToolContext` with an optional `onProgress` callback that the orchestrator provides.

- [ ] **Step 1: Extend `ToolContext` in `toolExecutor.ts`**

Change the `ToolContext` interface (line 19):

```typescript
interface ToolContext {
  convId: string;
  cwd: string;
  /** Optional callback for long-running tools to report progress via SSE. */
  onProgress?: (status: string) => void;
  /** Optional AbortSignal for cancellation of long-running tools. */
  signal?: AbortSignal;
}
```

Update the context construction (around line 126-129) to accept and pass through options:

```typescript
const context: ToolContext = {
  convId,
  cwd: session.cwd,
  onProgress: options?.onProgress,
  signal: options?.signal,
};
```

Add `options` parameter to `executeTool`:

```typescript
export async function executeTool(
  convId: string,
  toolCall: ToolCall,
  batchInfo?: { index: number; total: number },
  options?: { onProgress?: (status: string) => void; signal?: AbortSignal },
): Promise<ToolResult> {
```

- [ ] **Step 2: Pass `onProgress` from `chatOrchestrator.ts`**

In the orchestrator's tool execution loop (around line 624), pass an `onProgress` callback and the round's `AbortSignal`:

```typescript
const toolResult = await executeTool(
  conversationId,
  tc,
  isApprovalTool ? { index: approvalsSeen, total: approvalRequired.length } : undefined,
  {
    onProgress: (status: string) => {
      writeSSE(JSON.stringify({
        type: "tool_executing",
        tool_call_id: tc.id,
        name: tc.name,
        status,
      })).catch(() => {});
    },
    signal: roundAbortCtrl?.signal,
  },
);
```

Note: `roundAbortCtrl` is the round-level AbortController already present in the orchestrator. Find its exact variable name in context — it may be `roundAbortCtrl.signal` or similar.

- [ ] **Step 3: Verify TypeScript compiles**

```bash
cd server && ./node_modules/.bin/tsc --noEmit
```

- [ ] **Step 4: Commit**

```bash
git add server/src/services/toolExecutor.ts server/src/services/chatOrchestrator.ts
git commit -m "feat(tools): add onProgress callback to ToolContext for long-running tools"
```

---

## Task 7: Bonobo-Terminal — Tool Implementation (`generateVideo.ts`)

**Files:**
- Create: `server/src/tools/generateVideo.ts`
- Modify: `server/src/tools/index.ts`

**Reference files to read before implementing:**
- `server/src/tools/downloadFile.ts` (tool registration pattern)
- `server/src/services/toolExecutor.ts` (ToolContext interface)
- `server/src/services/ltxService.ts` (the lifecycle manager from Task 5)

- [ ] **Step 1: Create `generateVideo.ts` — imports and validation helpers**

```typescript
import { existsSync, statSync, readFileSync, writeFileSync, mkdirSync, createWriteStream, unlinkSync, renameSync } from "fs";
import { resolve, extname } from "path";
import { registerTool } from "../services/toolExecutor.js";
import { ltxService } from "../services/ltxService.js";
import { llamaManager } from "../services/llamaManager.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("generate-video");

const LTX_AUTH_TOKEN = process.env.LTX_AUTH_TOKEN ?? "";
// Match downloadManager convention: capitalized "Downloads", respect DOWNLOAD_DIR env var
const DOWNLOADS_DIR = process.env.DOWNLOAD_DIR ?? resolve(process.env.HOME ?? "/tmp", "Downloads");
if (!existsSync(DOWNLOADS_DIR)) mkdirSync(DOWNLOADS_DIR, { recursive: true });

const MAX_IMAGE_SIZE = 10 * 1024 * 1024; // 10MB
const VALID_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp"]);
const GENERATION_TIMEOUT_MS = 300_000; // 5 minutes
const POLL_INTERVAL_MS = 3000;

function authHeaders(): Record<string, string> {
  return { Authorization: `Bearer ${LTX_AUTH_TOKEN}` };
}
```

- [ ] **Step 2: Add `registerTool` with input validation**

```typescript
registerTool("generate_video", async (args, context) => {
  // 1. Validate auth token
  if (!LTX_AUTH_TOKEN) {
    return "Error: LTX_AUTH_TOKEN environment variable is not set";
  }

  const signal = context.signal; // AbortSignal from orchestrator

  // 2. Resolve image path — handle base64 data URIs from chat attachments
  let imagePath = String(args.image_path ?? "");
  if (!imagePath) return "Error: image_path is required";

  if (imagePath.startsWith("data:image/")) {
    // base64 data URI from chat attachment — decode to temp file
    const match = imagePath.match(/^data:image\/(png|jpeg|webp);base64,(.+)$/);
    if (!match) return "Error: Invalid image data URI";
    const [, format, b64data] = match;
    const ext = format === "jpeg" ? ".jpg" : `.${format}`;
    const tempName = `input_${Date.now()}${ext}`;
    const tempPath = resolve(DOWNLOADS_DIR, tempName);
    writeFileSync(tempPath, Buffer.from(b64data, "base64"));
    imagePath = tempPath;
    log.info(`Decoded base64 image to ${tempPath}`);
  }

  // 3. Validate image file
  if (!existsSync(imagePath)) return `Error: File not found: ${imagePath}`;

  const ext = extname(imagePath).toLowerCase();
  if (!VALID_EXTENSIONS.has(ext)) {
    return `Error: Unsupported image format '${ext}'. Use png, jpg, or webp`;
  }

  const stat = statSync(imagePath);
  if (stat.size > MAX_IMAGE_SIZE) {
    return `Error: Image exceeds 10MB limit (${(stat.size / 1024 / 1024).toFixed(1)}MB)`;
  }

  const prompt = String(args.prompt ?? "");
  if (!prompt) return "Error: prompt is required";

  // ... continued in next step
```

- [ ] **Step 3: Add container startup and image upload**

```typescript
  // 4. Ensure container is running (pass signal for cancellation)
  context.onProgress?.("Starting video service...");
  try {
    await ltxService.ensureRunning(signal);
  } catch (err) {
    return `Error: ${(err as Error).message}`;
  }

  const baseUrl = ltxService.baseUrl;

  // 4. Upload image
  context.onProgress?.("Uploading image...");
  const imageBuffer = readFileSync(imagePath);
  const blob = new Blob([imageBuffer], { type: `image/${ext.slice(1) === "jpg" ? "jpeg" : ext.slice(1)}` });
  const formData = new FormData();
  formData.append("file", blob, `input${ext}`);

  let remotePath: string;
  try {
    const uploadResp = await fetch(`${baseUrl}/upload`, {
      method: "POST",
      headers: authHeaders(),
      body: formData,
    });
    if (!uploadResp.ok) {
      const detail = await uploadResp.text();
      return `Error: Image upload failed (${uploadResp.status}): ${detail}`;
    }
    const uploadData = await uploadResp.json() as { path: string };
    remotePath = uploadData.path;
  } catch (err) {
    return `Error: Image upload failed: ${(err as Error).message}`;
  }
```

- [ ] **Step 4: Add job submission**

```typescript
  // 5. Submit generation job
  context.onProgress?.("Starting generation...");
  const generateBody: Record<string, unknown> = {
    image_path: remotePath,
    prompt,
    resolution: args.resolution ?? "hd",
    duration: args.duration ?? "medium",
    fps: 24,
    seed: args.seed ?? null,
    audio: args.audio ?? true,
  };

  let jobId: string;
  try {
    const genResp = await fetch(`${baseUrl}/generate`, {
      method: "POST",
      headers: { ...authHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify(generateBody),
    });
    if (genResp.status === 429) {
      return "Error: Video generation already in progress, try again shortly";
    }
    if (!genResp.ok) {
      const detail = await genResp.text();
      return `Error: Generation request failed (${genResp.status}): ${detail}`;
    }
    const genData = await genResp.json() as { job_id: string };
    jobId = genData.job_id;
  } catch (err) {
    return `Error: Generation request failed: ${(err as Error).message}`;
  }
```

- [ ] **Step 5: Add status polling loop with progress**

```typescript
  // 6. Poll for completion
  const deadline = Date.now() + GENERATION_TIMEOUT_MS;
  let lastProgress = 0;

  while (Date.now() < deadline) {
    // Check for cancellation
    if (signal?.aborted) {
      // Cancel server-side job
      fetch(`${baseUrl}/jobs/${jobId}`, { method: "DELETE", headers: authHeaders() }).catch(() => {});
      ltxService.scheduleShutdown();
      return "Error: Video generation was cancelled";
    }

    llamaManager.markChunkReceived();

    try {
      const statusResp = await fetch(`${baseUrl}/status/${jobId}`, {
        headers: authHeaders(),
      });
      if (!statusResp.ok) break;

      const status = await statusResp.json() as {
        status: string;
        progress?: number;
        error?: string;
        output_path?: string;
        seed?: number;
        resolution?: string;
        duration_seconds?: number;
        generation_time_seconds?: number;
        output_size_bytes?: number;
      };

      if (status.status === "completed") {
        // Proceed to download
        const outputFilename = status.output_path?.split("/").pop() ?? `${jobId}.mp4`;
        const outputUrl = `${baseUrl}/outputs/${outputFilename}`;

        context.onProgress?.("Downloading video...");

        // Atomic download with .partial
        const tempPath = resolve(DOWNLOADS_DIR, `${outputFilename}.partial`);
        const destPath = resolve(DOWNLOADS_DIR, outputFilename);

        try {
          const dlResp = await fetch(outputUrl, { headers: authHeaders(), signal });
          if (!dlResp.ok) throw new Error(`HTTP ${dlResp.status}`);

          const contentLength = Number(dlResp.headers.get("content-length") || 0);
          const writer = createWriteStream(tempPath);
          let bytesWritten = 0;

          for await (const chunk of dlResp.body as AsyncIterable<Uint8Array>) {
            writer.write(chunk);
            bytesWritten += chunk.length;
          }
          writer.end();
          await new Promise<void>((res, rej) => { writer.on("finish", res); writer.on("error", rej); });

          if (contentLength > 0 && bytesWritten !== contentLength) {
            unlinkSync(tempPath);
            return `Error: Download incomplete (${bytesWritten}/${contentLength} bytes). Remote URL: ${outputUrl}`;
          }

          renameSync(tempPath, destPath);
        } catch (err) {
          try { unlinkSync(tempPath); } catch {}
          return `Error: Download failed: ${(err as Error).message}. Remote URL: ${outputUrl}`;
        }

        ltxService.scheduleShutdown();

        const sizeMb = ((status.output_size_bytes ?? 0) / 1024 / 1024).toFixed(1);
        const genTime = Math.round(status.generation_time_seconds ?? 0);

        return [
          "Video generated successfully.",
          `Path: ${destPath}`,
          `Duration: ${status.duration_seconds ?? "?"}s | Resolution: ${status.resolution ?? "?"} | Audio: ${generateBody.audio ? "yes" : "no"}`,
          `Size: ${sizeMb} MB | Generation time: ${genTime}s | Seed: ${status.seed ?? "random"}`,
          status.seed != null ? `Use seed ${status.seed} to reproduce this result.` : "",
        ].filter(Boolean).join("\n");
      }

      if (status.status === "failed") {
        ltxService.scheduleShutdown();
        return `Error: Video generation failed: ${status.error ?? "unknown error"}`;
      }

      // Still running — report progress
      if (status.progress != null && status.progress !== lastProgress) {
        lastProgress = status.progress;
        context.onProgress?.(`Generating video... ${Math.round(status.progress * 100)}%`);
      }
    } catch (err) {
      log.warn(`Status poll error: ${(err as Error).message}`);
    }

    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
  }

  // Timeout
  ltxService.scheduleShutdown();
  // Try to cancel the job
  fetch(`${baseUrl}/jobs/${jobId}`, { method: "DELETE", headers: authHeaders() }).catch(() => {});
  return "Error: Video generation timed out after 5 minutes";
});
```

- [ ] **Step 6: Add import to `tools/index.ts`**

Add at the end of the file:
```typescript
// Phase 7: Video generation tool
import "./generateVideo.js";
```

- [ ] **Step 7: Verify TypeScript compiles**

```bash
cd server && ./node_modules/.bin/tsc --noEmit
```

- [ ] **Step 8: Commit**

```bash
git add server/src/tools/generateVideo.ts server/src/tools/index.ts
git commit -m "feat(tools): add generate_video tool implementation"
```

---

## Task 8: Integration Test — End-to-End Smoke Test

- [ ] **Step 1: Verify the Docker image builds on melmbox**

```bash
ssh melmbox "cd /mnt/fast/ltx-video-server && docker compose build 2>&1 | tail -5"
```

Expected: successful build.

- [ ] **Step 2: Verify model files are present**

```bash
ssh melmbox "ls -lh /mnt/fast/ltx-models/"
```

Expected: all model files present.

- [ ] **Step 3: Start bonobo-terminal dev server**

```bash
bun run dev:server
```

- [ ] **Step 4: Test the health probe (container should be idle)**

```bash
curl -s http://192.168.30.50:8190/health
```

Expected: connection refused (container not running).

- [ ] **Step 5: Test `generate_video` via the chat API**

Use the chat interface in the browser. Send a message like:
> "Generate a video from /path/to/test-image.png showing a slow zoom in"

Expected flow:
1. Tool approval prompt appears (riskTier: execute)
2. After approval: "Starting video service..." progress
3. Container starts on melmbox (verify with `ssh melmbox "docker ps"`)
4. "Generating video... X%" progress updates
5. Video file appears in `~/downloads/`
6. After 5 minutes idle, container shuts down

- [ ] **Step 6: Verify idle shutdown**

Wait 5 minutes after the last generation, then:
```bash
ssh melmbox "docker ps --filter name=ltx-video"
```

Expected: no containers running.

- [ ] **Step 7: Final commit — update spec with actual benchmarks**

After the smoke test, update the spec with actual generation times and file sizes observed.

```bash
git add -A
git commit -m "feat: LTX-2.3 image-to-video service — complete implementation"
```
