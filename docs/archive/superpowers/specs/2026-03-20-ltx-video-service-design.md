# LTX-2.3 Image-to-Video Service

**Date:** 2026-03-20
**Status:** Draft
**Author:** Claude + ishevchenko

## Overview

Add image-to-video generation to bonobo-terminal by running LTX-2.3 (quantized Q4_K_M) as an on-demand Docker service on melmbox, exposed via a FastAPI HTTP wrapper. A new `generate_video` built-in tool lets the LLM agent generate video from a source image and text prompt.

## Hardware Target

| Spec | Value |
|------|-------|
| Host | melmbox (192.168.30.50) |
| GPU | RTX 4070 Ti SUPER — 16GB VRAM |
| CPU | AMD Ryzen 7 5700X (8c/16t) |
| RAM | 32GB |
| Storage | `/mnt/fast` — 2.3TB NVMe (1.9TB free) |
| CUDA | Compute 8.9 |

## Architecture

```
bonobo-terminal (local)              melmbox (192.168.30.50)
┌─────────────────────┐              ┌──────────────────────────┐
│  toolRouter.ts      │              │  Docker: ltx-video-server│
│  ┌────────────────┐ │   HTTP       │  ┌────────────────────┐  │
│  │ generate_video │─┼──────────────┼──│ FastAPI (port 8190)│  │
│  │    tool        │ │              │  │  ┌──────────────┐  │  │
│  └────────────────┘ │              │  │  │ ltx-pipelines│  │  │
│         │           │              │  │  └──────┬───────┘  │  │
│  ┌──────▼─────────┐ │              │  └─────────┼──────────┘  │
│  │ direct fetch   │ │   HTTP       │            │ GPU         │
│  │ (pull output)  │─┼──────────────┼── /mnt/fast/ltx-outputs  │
│  └────────────────┘ │              │   /mnt/fast/ltx-models   │
└─────────────────────┘              └──────────────────────────┘
```

### On-Demand Lifecycle

The container is **not** persistent. It starts on first `generate_video` call and shuts down after 5 minutes of idle. Lifecycle is managed by `ltxService.ts` (see [Lifecycle Manager](#lifecycle-manager)).

1. Tool calls `ltxService.ensureRunning()` — acquires operation lock, checks `GET melmbox:8190/health`
2. If unreachable: VRAM pre-flight check, then SSH start via `Bun.spawn(["ssh", ...])` (key-based auth)
3. Poll `/health` until ready (model loading: ~30-60s cold start)
4. After generation completes, `ltxService.scheduleShutdown()` starts a 5-minute idle timer
5. If another request arrives, the timer resets
6. On timeout: SSH `docker compose down`

This frees GPU VRAM for Ollama and other services when not generating video.

### VRAM Coordination with Ollama

Melmbox's 16GB GPU is shared between Ollama (embeddings, summarizer) and LTX. Before starting the LTX container, `ltxService.ensureRunning()` performs a VRAM pre-flight check:

1. SSH: `nvidia-smi --query-gpu=memory.used --format=csv,noheader,nounits` on melmbox
2. If VRAM used > 4096 MB (Ollama has models loaded):
   - Call `POST http://melmbox:11434/api/generate` with `{ "model": "<loaded_model>", "keep_alive": 0 }` to unload Ollama models
   - Wait 5s for VRAM release
   - Re-check VRAM
3. If VRAM still > 6144 MB after unload attempt: return error "GPU memory unavailable — another service is using VRAM. Free GPU memory on melmbox and retry."

This prevents CUDA OOM crashes from concurrent GPU usage.

## Docker Service

### File Layout

All files live on melmbox at `/mnt/fast/ltx-video-server/`:

```
ltx-video-server/
├── Dockerfile
├── docker-compose.yml
├── server.py            # FastAPI app
├── requirements.txt     # ltx-pipelines, fastapi, uvicorn
└── .env                 # LTX_AUTH_TOKEN
```

### Dockerfile

Base: `nvidia/cuda:12.7.1-runtime-ubuntu24.04`
- Python 3.12 + pip + curl (for healthcheck)
- Install `ltx-pipelines`, `fastapi`, `uvicorn`, `python-multipart`
- Model path: `/models` (volume mount)
- Output path: `/outputs` (volume mount)
- Expose port 8190

### docker-compose.yml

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

`restart: "no"` because lifecycle is managed by bonobo-terminal, not Docker.

## FastAPI Server (`server.py`)

### Authentication

All endpoints except `/health` require `Authorization: Bearer <token>` header. Token set via `LTX_AUTH_TOKEN` env var. Bonobo-terminal reads the same token from its own `LTX_AUTH_TOKEN` env var. `/health` is exempt to support the Docker healthcheck (plain `curl`) and the startup probe.

**Token management:** Generate a cryptographically random 32-byte hex string during initial setup. Store in `melmbox:/mnt/fast/ltx-video-server/.env` and as an env var on the bonobo-terminal host. Independent of the main API auth token.

### Security Considerations

All HTTP traffic to melmbox:8190 is unencrypted. This is acceptable for the trusted LAN (192.168.30.0/24). If the network topology changes, HTTPS or SSH tunneling should be added.

### Model Loading

The LTX pipeline is loaded **lazily on first `/generate` request**, not on server startup. This keeps container startup fast (~5s) and defers VRAM allocation until needed. `/health` reports `loading` while the pipeline initializes, `ready` once loaded.

### Background Job Execution

Generation runs in a `threading.Thread`. A module-level lock ensures one job at a time. A second request while busy returns `429 Too Many Requests`.

Progress is tracked via a shared dict keyed by `job_id`, updated by a callback passed to the pipeline.

### Server-Side Idle Timeout (Defense-in-Depth)

The FastAPI server tracks the last request timestamp. If no requests arrive within `LTX_IDLE_TIMEOUT` seconds (default 600 = 10 minutes), the server calls `sys.exit(0)`, causing the container to stop. This protects against bonobo-terminal crashes, network partitions, and forgotten containers. The 10-minute server-side timeout is intentionally longer than the 5-minute client-side shutdown to avoid races.

### Structured Logging

All requests, job lifecycle events, and errors are logged in JSON format to stdout (captured by Docker):

```json
{"ts": "...", "event": "job_start", "job_id": "abc", "resolution": "960x544", "duration": 5, "vram_mb": 8200}
{"ts": "...", "event": "job_complete", "job_id": "abc", "elapsed_s": 67.2, "output_size_mb": 24.3}
{"ts": "...", "event": "job_failed", "job_id": "abc", "error": "CUDA out of memory", "elapsed_s": 12.1}
```

### Endpoints

#### `POST /upload`

Upload a source image for video generation.

- **Content-Type:** `multipart/form-data`
- **Body:** `file` (image/png, image/jpeg, image/webp — max 10MB)
- **Validation:** Check magic bytes match claimed content type. Max 10 pending input images (returns 429 if exceeded).
- **Response:** `{ "path": "/outputs/input_abc123.png" }`

Saves to `/outputs/` with a UUID prefix. Input images cleaned up after their generation job completes.

#### `POST /generate`

Start an image-to-video generation job.

```json
{
  "image_path": "/outputs/input_abc123.png",
  "prompt": "a cat walking through a garden",
  "resolution": "hd",
  "duration": "medium",
  "fps": 24,
  "seed": null,
  "audio": true
}
```

- **Response:** `202 Accepted`
  ```json
  { "job_id": "abc123", "estimated_seconds": 60 }
  ```

**Parameter validation:**
- `resolution`: preset name or custom `WxH` (multiples of 32, each dimension 256-1280 inclusive)
- `duration`: preset name or numeric string (1.0-10.0 seconds)
- `seed`: `null` or omit for random, explicit integer for reproducible output
- Returns `422` with accepted values on validation failure

#### `GET /status/{job_id}`

Poll generation progress.

```json
{ "status": "running", "progress": 0.45, "eta_seconds": 30 }
```
```json
{
  "status": "completed",
  "output_path": "/outputs/abc123.mp4",
  "duration_seconds": 5.0,
  "seed": 42,
  "resolution": "960x544",
  "generation_time_seconds": 67.2,
  "output_size_bytes": 25165824
}
```
```json
{ "status": "failed", "error": "CUDA out of memory" }
```

Statuses: `loading` | `running` | `completed` | `failed`

#### `DELETE /jobs/{job_id}`

Cancel a running generation job. Sends a cancellation signal to the generation thread, which aborts at the next denoising step checkpoint. Returns `200` if cancelled, `404` if job not found, `409` if already completed/failed.

#### `GET /outputs/{filename}`

Serve generated video files for download. Validates filename contains no path traversal (`../`). Supports `Range` headers for partial downloads.

#### `GET /health`

```json
{
  "status": "ready",
  "model": "LTX-2.3-Q4_K_M",
  "gpu_memory_used_mb": 8200,
  "uptime_seconds": 342,
  "jobs_completed": 3
}
```

Statuses: `loading` (model warming up) | `ready` | `busy` (generation in progress) | `error` (model failed to load)

### Resolution Presets

| Preset | Pixels | Aspect | Notes |
|--------|--------|--------|-------|
| `sd` | 512x288 | 16:9 | Fast, low VRAM |
| `sd-portrait` | 288x512 | 9:16 | Portrait SD |
| `hd` | 960x544 | ~16:9 | Recommended for 16GB |
| `hd-portrait` | 544x960 | ~9:16 | Portrait HD |
| `fullhd` | 1280x720 | 16:9 | May be tight on 16GB |
| `square` | 544x544 | 1:1 | Square format |

Custom `WxH` strings: multiples of 32, each dimension 256-1280 inclusive.

### Duration Presets

| Preset | Seconds |
|--------|---------|
| `short` | 3 |
| `medium` | 5 |
| `long` | 8 |

Numeric string values also accepted (1.0-10.0 seconds).

### Defaults

| Parameter | Default |
|-----------|---------|
| `resolution` | `hd` |
| `duration` | `medium` |
| `fps` | 24 |
| `seed` | `null` (random) |
| `audio` | true |

### Expected Performance

Estimates based on RTX 4070 Ti SUPER with Q4_K_M. Must be verified with actual benchmarks during implementation.

| Resolution | Duration | Est. Generation Time | Est. Output Size |
|------------|----------|---------------------|-----------------|
| `sd` (512x288) | 3s | ~20-40s | ~5-10MB |
| `hd` (960x544) | 5s | ~60-120s | ~15-30MB |
| `hd` (960x544) | 8s | ~90-180s | ~25-50MB |
| `fullhd` (1280x720) | 5s | ~120-240s | ~30-60MB |

The 300s generation timeout provides headroom for the slowest case.

### Output Cleanup

Generated videos older than 24 hours are deleted by a background cleanup task that runs every hour. Input images are deleted immediately after their generation job completes (success or failure).

## Model Files

All stored at `/mnt/fast/ltx-models/`. Exact file sizes must be verified from the HuggingFace repo during implementation.

| File | Source | Est. Size |
|------|--------|-----------|
| `ltx-2.3-Q4_K_M.gguf` | [unsloth/LTX-2.3-GGUF](https://huggingface.co/unsloth/LTX-2.3-GGUF) | ~10.7GB |
| Text encoder files | [Lightricks/LTX-2.3](https://huggingface.co/Lightricks/LTX-2.3) | TBD — verify actual sizes |
| Text projection | [Lightricks/LTX-2.3](https://huggingface.co/Lightricks/LTX-2.3) | TBD |
| Video VAE | [Lightricks/LTX-2.3](https://huggingface.co/Lightricks/LTX-2.3) | TBD |
| Audio VAE | [Lightricks/LTX-2.3](https://huggingface.co/Lightricks/LTX-2.3) | TBD |

**VRAM budget:** The GGUF Q4_K_M transformer uses ~8GB VRAM. The text encoder offloads to system RAM. Total VRAM at peak should stay under 12GB. Verify with actual model files before deploying.

## Bonobo-Terminal Integration

### Lifecycle Manager

New file: `server/src/services/ltxService.ts`

A stateful module (pattern from `llamaManager.ts`) that owns:

- **Container state:** `idle` | `starting` | `ready` | `busy` | `stopping` | `error`
- **Operation lock:** Async mutex (`_opLock: Promise<void>`) serializing `ensureRunning()`, `shutdown()` — same pattern as `llamaManager.withLock()`. Prevents races between concurrent tool calls and between start/stop.
- **Idle timer:** Module-level `setTimeout`, reset on every request, cleared on shutdown. If the timer fires but SSH shutdown fails, log a warning — the container's own server-side idle timeout (10 min) will stop it eventually.
- **Error state + cooldown:** If the container fails to start 3 times in 5 minutes, enter `error` state. Do not retry until cooldown expires (5 minutes) or manually cleared. Prevents restart loops.
- **Startup probe:** On `ltxService` module initialization, check if the container is already running (health check). If running, adopt it (set state to `ready`, start idle timer). If not, leave as `idle`. This handles bonobo-terminal restarts with orphaned containers.

**`ensureRunning()` flow:**
1. Acquire operation lock
2. If state is `ready` or `busy`: return immediately
3. If state is `error`: check cooldown, return error if not expired
4. If state is `stopping`: wait for stop to complete (max 10s), then proceed
5. Set state to `starting`
6. VRAM pre-flight check (see Architecture section)
7. SSH: `Bun.spawn(["ssh", "-o", "ConnectTimeout=10", "melmbox", "cd /mnt/fast/ltx-video-server && docker compose up -d"])`
8. Poll `/health` every 3s, up to 120s (40 attempts). On each poll, call `markChunkReceived()`.
   - If `/health` returns `error` status (deterministic failure): fail immediately, don't wait 120s
   - If SSH command returns non-zero: fail immediately with stderr
9. On success: set state to `ready`
10. On failure: increment failure counter, set state to `error` if 3 failures in 5 min

**SSH execution:** Uses `Bun.spawn(["ssh", "-o", "ConnectTimeout=10", "melmbox", "..."])` with a 30s process timeout. Key-based auth via `~/.ssh/config`. No dependency on `sshManager` — avoids the approval flow for an internal infrastructure operation. SSH failures (exit code 255 = auth failure, connection refused) are distinguished from melmbox-unreachable in error messages.

### Image Path Flow

The LLM agent receives images from users in two ways:

1. **File attachment in chat UI:** The user attaches an image via the chat input. The frontend `useFileAttachment` hook validates it and the image is sent as part of the chat message. The image data lands in the conversation message as a base64-encoded content part. **The `generate_video` tool cannot directly use this** — the tool needs a local filesystem path.

2. **Existing file path:** The user references a file already on disk (e.g., from a screenshot, download, or `write_file` tool).

**For case 1**, the tool implementation must:
- Check if `image_path` is a base64 data URI or a reference to an attached image
- If so, decode and write it to a temp file in the downloads directory
- Use that temp file path for the upload

**For case 2**, the tool validates the path exists.

The tool description explicitly states: "Absolute local file path. If the user provides a URL, download it first using exec_command with curl or wget."

### Video File Download

The `downloadManager` blocks private IPs (SSRF protection), so we **do not use it** for pulling videos from melmbox. Instead, the tool fetches directly with atomic write:

```typescript
const resp = await fetch(outputUrl, {
  headers: { Authorization: `Bearer ${LTX_AUTH_TOKEN}` },
  signal, // AbortSignal from orchestrator
});
const contentLength = Number(resp.headers.get("content-length") || 0);
const tempPath = resolve(DOWNLOADS_DIR, `${filename}.partial`);
const dest = resolve(DOWNLOADS_DIR, filename);
const writer = createWriteStream(tempPath);
let bytesWritten = 0;
for await (const chunk of resp.body) {
  writer.write(chunk);
  bytesWritten += chunk.length;
}
writer.end();
// Verify completeness
if (contentLength > 0 && bytesWritten !== contentLength) {
  unlinkSync(tempPath);
  throw new Error(`Download incomplete: ${bytesWritten}/${contentLength} bytes`);
}
renameSync(tempPath, dest); // Atomic rename
```

On abort or error, the `.partial` file is deleted.

### Cancellation / Abort Support

The tool accepts the orchestrator's `AbortSignal` (from `roundAbortCtrl.signal`). On abort:

1. Cancel the health/status polling loop
2. If a job is running: `DELETE http://melmbox:8190/jobs/{job_id}` to cancel server-side generation
3. Delete any `.partial` download file
4. Return error: "Video generation was cancelled"

This handles: user deletes conversation during generation, SSE connection drops, orchestrator round timeout.

### Health Monitor Integration

The tool's polling loops (health check + job status) call `markChunkReceived()` every iteration to prevent the health monitor from triggering a false-positive "inference stuck" restart of llama-server. This follows the pattern from tool approval waits and compaction phases. Import via `llamaManager.healthMonitor.markChunkReceived()`.

### Progress Feedback

During the generation polling loop, the tool emits `tool_executing` SSE events (the same event type used during `exec_command` tool execution) to show progress in the chat UI:

```typescript
// Inside the polling loop:
if (context.writeSSE) {
  context.writeSSE(JSON.stringify({
    type: "tool_executing",
    tool_call_id: context.toolCallId,
    name: "generate_video",
    status: `Generating video... ${Math.round(progress * 100)}%`,
  }));
}
```

The frontend already handles `tool_executing` events in `chatService.ts` line 99. This prevents the user from seeing a blank chat for minutes.

### Tool Definition

New export `VIDEO_TOOLS` in `server/src/config/toolDefinitions.ts`:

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
          description: "Resolution preset (default: hd). sd=512x288, hd=960x544, fullhd=1280x720, square=544x544. Portrait variants swap width/height.",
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

**Key design decisions:**
- `resolution` and `duration` use `enum` type to prevent LLM hallucination. Custom `WxH` and numeric durations are accepted by the FastAPI server but not advertised in the tool schema — advanced users can pass them and the tool will forward them.
- `fps` removed from tool schema (hardcoded to 24) — the LLM would not know what value to use and it wastes tool-schema tokens.
- `riskTier: "execute"` — requires user approval before starting. This is intentional: the operation consumes significant GPU resources on a remote host for 1-3 minutes. Approval happens before the blocking generation, so UX is: approve → wait → result.

### Risk Tier Registration

Add to `RISK_TIERS` map in `server/src/services/commandRisk.ts`:

```typescript
generate_video: "execute",
```

Without this, `needsApproval("generate_video")` returns `false` (unknown tools default to auto-approved).

### Tool Router

New trigger in `TOOL_TRIGGERS` array in `server/src/services/toolRouter.ts`:

```typescript
{
  label: "video",
  pattern: /\b(generate.*video|make.*video|create.*video|image.?to.?video|ltx|animate.*(?:image|photo|picture|screenshot)|video.*from.*(?:image|photo)|turn.*(?:into|to).*video)\b/i,
  tools: VIDEO_TOOLS,
}
```

Pattern covers natural phrasings: "generate a video", "make a video from this image", "animate this photo", "turn this into a video", "image to video". Avoids false positives on CSS/UI terms.

### Tool Implementation

New file: `server/src/tools/generateVideo.ts`

```
registerTool("generate_video", async (args, context) => {
  1. Validate LTX_AUTH_TOKEN env var is set (fail immediately if not)
  2. Validate image_path:
     - Check file exists locally
     - Check file size < 10MB
     - Check extension is png/jpg/jpeg/webp
  3. Call ltxService.ensureRunning() (acquires lock, VRAM check, SSH start, health poll)
     - markChunkReceived() on each health poll iteration
     - AbortSignal propagated — cancels if user aborts
  4. Read local image file into buffer
  5. Upload image: POST melmbox:8190/upload (multipart, with auth)
  6. Submit job: POST melmbox:8190/generate (with auth)
  7. Poll GET /status/{job_id} every 3s:
     - markChunkReceived() each iteration
     - Emit tool_executing SSE events with progress %
     - On AbortSignal: DELETE /jobs/{job_id}, return cancellation error
     - On "completed": proceed to download
     - On "failed": return error with detail from response
     - Timeout after 300s: return timeout error
  8. Download video: fetch() → .partial file → verify Content-Length → atomic rename
  9. Call ltxService.scheduleShutdown()
  10. Return structured result:
      "Video generated successfully.
       Path: /absolute/path/to/downloads/abc123.mp4
       Duration: 5.0s | Resolution: 960x544 | Audio: yes
       Size: 24.3 MB | Generation time: 67s | Seed: 42
       Use seed 42 to reproduce this result."
})
```

### Tool Index Registration

Add to `server/src/tools/index.ts`:

```typescript
import "./generateVideo.js";
```

### Network Registry

Add to melmbox services in `server/src/config/networkRegistry.ts`:

```typescript
{ name: "LTX-Video", port: 8190, healthPath: "/health" }
```

## Data Flow

```
User: "make a video from this cat photo walking through a garden"
  │
  ▼
toolRouter.ts — "make.*video" matches → inject generate_video
  │
  ▼
LLM calls generate_video({ image_path: "/path/to/cat.png", prompt: "..." })
  │
  ▼ (User approves tool call — riskTier: execute)
  │
tools/generateVideo.ts
  ├── Validate LTX_AUTH_TOKEN set
  ├── Validate /path/to/cat.png exists, < 10MB, valid extension
  │
  ├── ltxService.ensureRunning() [acquires _opLock]
  │   ├── State: idle → starting
  │   ├── VRAM pre-flight: SSH nvidia-smi → 2GB used (Ollama idle) ✓
  │   ├── SSH: Bun.spawn(["ssh", "-o", "ConnectTimeout=10", "melmbox", "... docker compose up -d"])
  │   ├── Poll /health every 3s + markChunkReceived() (up to 120s)
  │   │   └── SSE: tool_executing "Starting video service..."
  │   ├── /health → { status: "ready" }
  │   └── State: starting → ready [releases _opLock]
  │
  ├── POST melmbox:8190/upload (multipart + Bearer token)
  │   └── → { path: "/outputs/input_a1b2.png" }
  │
  ├── POST melmbox:8190/generate (Bearer token)
  │   └── → { job_id: "a1b2c3", estimated_seconds: 60 }
  │
  ├── Poll GET /status/a1b2c3 every 3s + markChunkReceived()
  │   ├── SSE: tool_executing "Generating video... 45%"
  │   ├── { status: "running", progress: 0.45 }
  │   └── { status: "completed", output_path: "/outputs/a1b2c3.mp4", seed: 42, ... }
  │
  ├── fetch(outputUrl) → /downloads/a1b2c3.mp4.partial → verify → rename
  │
  ├── ltxService.scheduleShutdown() (5-min timer)
  │
  └── Return structured result with path, seed, timing, size
```

## Error Handling

| Error | Behavior |
|-------|----------|
| `LTX_AUTH_TOKEN` not set | Immediate error: "LTX_AUTH_TOKEN environment variable is not set" |
| Image not found locally | Early error: "File not found: /path/to/image.png" |
| Image too large (>10MB) | Early error: "Image exceeds 10MB limit" |
| Invalid image extension | Early error: "Unsupported image format. Use png, jpg, or webp" |
| Melmbox unreachable (network) | Immediate error after 2-3 retries with 2s delay: "melmbox is unreachable — check network" |
| SSH auth failure (exit 255) | Error: "Cannot connect to melmbox via SSH — check SSH key configuration" |
| SSH command failure (non-zero) | Error with stderr: "Failed to start LTX container: {stderr}" |
| VRAM unavailable (>6GB used after unload) | Error: "GPU memory unavailable — another service is using VRAM on melmbox" |
| Container fails to start (3x in 5 min) | Error + cooldown: "LTX container failed to start (3 attempts). Retry in 5 minutes." |
| Model loading timeout (>120s) | Error: "LTX model loading timed out after 120 seconds" |
| Model loading error (deterministic) | Immediate error from /health error status — no 120s wait |
| Server busy (429) | Error: "Video generation already in progress, try again shortly" (no retry) |
| Generation fails (OOM, bad input) | Surface error detail from `/status` response |
| Generation timeout (>300s) | Error: "Video generation timed out after 5 minutes" |
| User cancels / abort signal | DELETE /jobs/{id}, cleanup .partial file: "Video generation was cancelled" |
| Invalid resolution/duration | FastAPI returns 422 — tool surfaces the `detail` field with accepted values |
| Upload 422 (bad format/magic bytes) | Surface FastAPI error detail |
| Download interrupted | Delete .partial file, error with remote URL as fallback |
| Download size mismatch | Delete .partial file, error: "Download incomplete" |
| SSH shutdown fails | Log warning — server-side 10-min idle timeout handles cleanup |

## Scope

### In Scope

- Docker container with FastAPI wrapper for LTX-2.3 image-to-video
- GGUF Q4_K_M quantized model for 16GB VRAM
- `generate_video` built-in tool with keyword-triggered routing
- `ltxService.ts` lifecycle manager with operation lock, error state, cooldown, startup probe
- VRAM pre-flight check and Ollama model unloading
- Cancellation via `DELETE /jobs/{id}` and AbortSignal propagation
- Direct fetch for video download with atomic rename (bypasses downloadManager private IP block)
- Bearer token auth on FastAPI endpoints
- Resolution/duration as enums in tool schema (custom values accepted server-side)
- Seed in return value for reproducibility
- Progress feedback via `tool_executing` SSE events
- Server-side idle timeout (10 min) as defense-in-depth
- Input image cleanup after generation, output video cleanup after 24h
- `RISK_TIERS` map registration for approval flow
- Tool index registration in `tools/index.ts`
- Network registry entry for health monitoring
- Docker healthcheck directive
- Structured JSON logging on FastAPI side

### Out of Scope (Future)

- Inline video player in chat UI
- Text-to-video (no source image) — if added later, `image_path` becomes optional
- Video-to-video (style transfer)
- LoRA fine-tuning support
- Spatial/temporal upscaler pipeline
- Job queue for concurrent generation
- Persistent container mode
- Web UI for the FastAPI server
- Custom resolution/duration in tool schema (accepted by server, not advertised to LLM)

### Known Limitations

- **Single job at a time.** No queue — second request gets 429.
- **Orphaned container on crash.** If bonobo-terminal crashes and the startup probe does not run (e.g., crash during import), the container runs until its 10-minute server-side idle timeout.
- **VRAM coordination is best-effort.** The pre-flight check queries `nvidia-smi` at a point in time. Another process could allocate VRAM between the check and LTX model loading.
- **Tool blocks the orchestrator round.** A 2-3 minute tool execution monopolizes the round — the LLM cannot do other work until the video is generated.
- **LAN-only security.** No TLS. Bearer token sent in cleartext.

## New Files

| File | Location | Purpose |
|------|----------|---------|
| `server/src/services/ltxService.ts` | bonobo-terminal | Lifecycle manager (state, lock, SSH, idle timer, VRAM check) |
| `server/src/tools/generateVideo.ts` | bonobo-terminal | Tool implementation |
| `server/src/config/toolDefinitions.ts` | bonobo-terminal | Add `VIDEO_TOOLS` export (modify existing) |
| `server/src/services/toolRouter.ts` | bonobo-terminal | Add video trigger (modify existing) |
| `server/src/services/commandRisk.ts` | bonobo-terminal | Add `generate_video: "execute"` (modify existing) |
| `server/src/tools/index.ts` | bonobo-terminal | Add import (modify existing) |
| `server/src/config/networkRegistry.ts` | bonobo-terminal | Add LTX-Video service (modify existing) |
| `/mnt/fast/ltx-video-server/Dockerfile` | melmbox | Container image |
| `/mnt/fast/ltx-video-server/docker-compose.yml` | melmbox | Service definition |
| `/mnt/fast/ltx-video-server/server.py` | melmbox | FastAPI app |
| `/mnt/fast/ltx-video-server/requirements.txt` | melmbox | Python deps |
| `/mnt/fast/ltx-video-server/.env` | melmbox | Auth token |
