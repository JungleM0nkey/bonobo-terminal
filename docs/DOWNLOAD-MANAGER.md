# Download Manager

Built-in download manager for large files (model weights, datasets, etc.) with parallel chunked downloads, resume support, and real-time progress tracking.

## Overview

The download manager provides three access methods:

1. **UI** - Downloads tab in the right panel with modal for adding URLs
2. **Slash command** - `/download <url>` in the chat input
3. **LLM tool** - The model can invoke `download_file` when users ask it to download something

Downloads use [EasyDL](https://github.com/andresusanto/easydl) for 5-connection parallel chunked transfers with automatic retry and resume.

## Architecture

```
Frontend (React)                    Backend (Bun + Hono)
+------------------+   SSE/REST    +----------------------+
| Downloads Tab    |<--------------| /api/downloads       |
| (RightPanel)     |               |   POST   -> start    |
|                  |               |   GET    -> list      |
| Progress bars    |<--- SSE -----+   GET /:id/progress   |
| Pause/Resume/X   |               |   POST /:id/pause    |
|                  |               |   POST /:id/resume   |
| useDownloads()   |               |   DELETE /:id        |
| appStore slice   |               |                      |
+------------------+               | downloadManager.ts   |
                                   |   +-- EasyDL instances|
                                   +----------------------+
                                          |
                                   +----------------------+
                                   | download_file tool   |
                                   | (LLM tool calling)   |
                                   +----------------------+
```

## API Reference

All routes require Bearer token authentication (`Authorization: Bearer <token>`).

### POST /api/downloads

Start a new download.

**Request:**
```json
{
  "url": "https://huggingface.co/TheBloke/model/resolve/main/model-Q8_0.gguf",
  "filename": "model-Q8_0.gguf"  // optional, auto-detected from URL
}
```

**Response (201):**
```json
{
  "id": "a1b2c3d4-...",
  "filename": "model-Q8_0.gguf",
  "totalBytes": 0
}
```

`totalBytes` is 0 initially; the actual size resolves asynchronously after the HTTP HEAD request completes.

### GET /api/downloads

List all downloads with their current state.

**Response (200):**
```json
[
  {
    "id": "a1b2c3d4-...",
    "url": "https://...",
    "filename": "model-Q8_0.gguf",
    "destPath": "/home/user/Downloads/model-Q8_0.gguf",
    "status": "downloading",
    "downloaded": 2621440,
    "total": 5242880,
    "speed": 1048576,
    "percent": 50
  }
]
```

### GET /api/downloads/:id/progress

Server-Sent Events stream for real-time progress updates.

**Events:**
```
data: {"type":"progress","id":"...","downloaded":2621440,"total":5242880,"speed":1048576,"percent":50,"status":"downloading"}

data: {"type":"complete","id":"...","path":"/home/user/Downloads/model-Q8_0.gguf"}

data: {"type":"error","id":"...","error":"Network timeout"}
```

The stream closes automatically on completion or error.

### POST /api/downloads/:id/pause

Pause an active download. Preserves downloaded chunks on disk for later resume.

### POST /api/downloads/:id/resume

Resume a paused download. EasyDL auto-detects existing chunks and continues from where it left off.

### DELETE /api/downloads/:id

Cancel a download and clean up all partial/chunk files.

## LLM Tool: download_file

The `download_file` tool is dynamically injected into the LLM's available tools when the user's message matches:

```
/download|fetch.*file|save.*file|pull.*model|\.gguf|\.safetensors|huggingface\.co.*resolve/
```

**Tool definition:**
```json
{
  "name": "download_file",
  "parameters": {
    "url": "string (required) - Full URL starting with http:// or https://",
    "filename": "string (optional) - Override filename"
  },
  "riskTier": "execute"
}
```

Risk tier `execute` means the user must approve the tool call before the download begins.

**Example LLM interaction:**
```
User: "Download the Q8 GGUF from this HuggingFace page"
LLM:  [calls download_file with url extracted from the page]
      -> User approves
      -> "Download started: model-Q8_0.gguf (4.8 GB)
          Download ID: a1b2c3d4-...
          Destination: /home/user/Downloads/model-Q8_0.gguf"
```

The tool handler waits up to 3 seconds for file metadata (size) to resolve before returning, so the LLM can report the file size to the user.

## Configuration

| Environment Variable | Default | Description |
|---------------------|---------|-------------|
| `DOWNLOAD_DIR` | `~/Downloads` | Directory where files are saved |

## EasyDL Settings

| Setting | Value | Description |
|---------|-------|-------------|
| `connections` | 5 | Parallel download streams |
| `maxRetry` | 3 | Retry attempts per chunk |
| `retryDelay` | 1000ms | Initial delay between retries |
| `retryBackoff` | 1000ms | Incremental backoff per retry |
| `reportInterval` | 500ms | Progress event frequency |
| `existBehavior` | `overwrite` | Overwrites existing files |

## Pause/Resume Implementation

EasyDL does not have native pause. The implementation uses a destroy/recreate pattern:

- **Pause**: `destroy()` the EasyDL instance. Downloaded chunks (`.0`, `.1`, etc.) remain on disk.
- **Resume**: Create a new EasyDL instance at the same destination path. EasyDL detects the existing chunk files and resumes from where it stopped.

## Frontend Components

### Downloads Tab

Added to `RightPanel.tsx` alongside Terminal and Knowledge tabs. Lazy-loaded via `React.lazy()`.

### DownloadsView

Main container with:
- Header bar with "Downloads" title and + button
- Scrollable list of `DownloadItemRow` components
- Empty state with icon and help text
- `AddDownloadModal` for URL input

### DownloadItemRow

Per-download card showing:
- Filename + status badge (color-coded: blue=downloading, yellow=paused, green=complete, red=error)
- Animated progress bar (active/paused states)
- Size: `downloaded / total` with speed indicator
- Action buttons: pause, resume, cancel

### Store Integration

Downloads use an ephemeral `DownloadSlice` in the Zustand store (not persisted to localStorage):

```typescript
interface DownloadSlice {
  downloads: Map<string, DownloadItem>;
  addDownload: (item: DownloadItem) => void;
  updateDownload: (id: string, update: Partial<DownloadItem>) => void;
  removeDownload: (id: string) => void;
}
```

The `useDownloads` hook manages SSE connections per download, tracking `AbortController` refs and cleaning up on unmount.

## Slash Command

```
/download <url>
```

Starts a download and shows a toast notification. Progress is tracked in the Downloads tab. The command validates the URL format before calling the backend.

## File Map

### Backend
| File | Purpose |
|------|---------|
| `server/src/services/downloadManager.ts` | Core download engine (EasyDL wrapper, in-memory state) |
| `server/src/routes/downloads.ts` | REST + SSE API routes |
| `server/src/tools/downloadFile.ts` | LLM tool handler |
| `server/src/tools/index.ts` | Tool registration (imports downloadFile) |
| `server/src/services/toolRouter.ts` | Tool definition, risk tier, trigger pattern |
| `server/src/index.ts` | Route registration |

### Frontend
| File | Purpose |
|------|---------|
| `src/types/downloads.ts` | `DownloadItem` and `DownloadStatus` types |
| `src/services/downloadService.ts` | API client + SSE consumer |
| `src/hooks/useDownloads.ts` | React hook (SSE lifecycle, store sync) |
| `src/stores/appStore.ts` | `DownloadSlice` (ephemeral state) |
| `src/components/downloads/DownloadsView.tsx` | Main downloads panel |
| `src/components/downloads/DownloadItem.tsx` | Single download row |
| `src/components/downloads/AddDownloadModal.tsx` | URL input modal |
| `src/components/downloads/DownloadsView.module.css` | Component styles |
| `src/components/layout/RightPanel.tsx` | Tab integration |
| `src/services/slashCommands.ts` | `/download` command |

### Dependencies
| Package | Version | Purpose |
|---------|---------|---------|
| `easydl` | 1.2.0 | Parallel chunked HTTP downloads with resume |
