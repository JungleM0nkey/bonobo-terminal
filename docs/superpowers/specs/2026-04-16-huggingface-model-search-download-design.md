# HuggingFace Model Search & Download — Specsheet

**Date:** 2026-04-16
**Status:** Draft
**Owner:** bonobo-terminal

---

## Overview

Add HuggingFace model search and download capabilities to bonobo-terminal's local settings panel. Users will be able to browse, filter, and download GGUF quantized models directly from HuggingFace without leaving the app.

---

## Background

### Current State
- bonobo-terminal manages local GGUF models via `model-presets.json`
- Models are manually downloaded via `huggingface-cli` or external tools
- No UI for browsing or discovering new models
- ik_llama.cpp binary updates handled separately (already implemented)

### Target Users
- Users running local LLMs who want to discover and try new models
- Users without CLI experience who prefer GUI-based model management
- Users who want to compare model sizes/quantizations before downloading

---

## HuggingFace API Reference

### Base URL
```
https://huggingface.co/api
```

### Key Endpoints

#### Search Models
```
GET /api/models
```
Query parameters:
| Param | Type | Description |
|-------|------|-------------|
| `search` | string | Search query (model name, author, capabilities) |
| `filter` | string | Filter tag (e.g., `gguf`, `llama.cpp`, `unsloth`) |
| `sort` | string | Sort field: `downloads`, `likes`, `trendingScore` |
| `direction` | int | Sort direction: `-1` = descending |
| `limit` | int | Max results (default 5, max 100) |
| `full` | bool | Return full metadata (default false) |

**Example:**
```bash
curl "https://huggingface.co/api/models?search=Qwen3.5-9B&filter=gguf&limit=10&sort=downloads&direction=-1"
```

#### Get Model Details
```
GET /api/models/{model_id}?blobs=false
```
Returns full model metadata including file list.

**Example:**
```bash
curl "https://huggingface.co/api/models/unsloth/Qwen3.5-9B-GGUF?blobs=false"
```

#### Download File (redirect to CDN)
```
GET https://huggingface.co/{author}/{repo}/resolve/main/{filename}
```
Returns 302 redirect to S3/CDN. Supports range requests for resume.

**Example:**
```
https://huggingface.co/unsloth/Qwen3.5-9B-GGUF/resolve/main/Qwen3.5-9B-Q4_K_M.gguf
```

### Useful Filter Tags
| Tag | Description |
|-----|-------------|
| `gguf` | GGUF quantized format (llama.cpp compatible) |
| `unsloth` | Unsloth-optimized quantizations |
| `llama.cpp` | llama.cpp compatible |
| `vision` | Vision multimodal models |
| `reasoning` | Chain-of-thought / reasoning models |

### Model Metadata Fields
```typescript
interface HFModel {
  id: string;                    // "unsloth/Qwen3.5-9B-GGUF"
  modelId: string;               // Same as id
  author: string;                // "unsloth"
  downloads: number;              // Total download count
  likes: number;                 // Community likes
  tags: string[];                // Capability tags
  pipeline_tag: string;          // Model type (text-generation, image-text-to-text, etc.)
  createdAt: string;             // ISO date
  lastModified: string;          // ISO date
  gated: boolean;                // Requires HF approval
  siblings: HFModelFile[];       // Files in the repo
}

interface HFModelFile {
  rfilename: string;             // Relative filename
  size: number;                 // Size in bytes
  blobId?: string;              // LFS pointer ID
  lfs?: {                       // LFS metadata (if large file)
    sha256: string;
    size: number;
    pointerSize: number;
  };
}
```

### Quantization Types (GGUF)
| Quant | Size vs Q8 | Quality | Notes |
|-------|------------|---------|-------|
| Q8_0 | 100% | Highest | Large file size |
| Q6_K | ~75% | Very high | Good balance |
| Q5_K_M | ~65% | High | Popular choice |
| Q5_K_S | ~62% | High | |
| Q4_K_M | ~56% | Good | **Most popular** |
| Q4_K_S | ~53% | Good | |
| Q4_0 | ~53% | Good | |
| Q3_K_M | ~47% | Medium | |
| Q3_K_S | ~44% | Medium | |
| IQ4_NL | ~48% | Good | Improved quantization |
| IQ4_XS | ~46% | Good | |
| UD-IQ2_M, UD-IQ3_XXS, etc. | Variable | Variable | Ultra-dense quantizations |

---

## Functional Specification

### Feature 1: Model Search Browser

#### UI Location
New collapsible section in **Local LLM Settings** panel, above/beside the existing preset selector.

#### Components

**1. Search Bar**
- Text input for search query
- Debounced search (300ms)
- Clear button when text present

**2. Filter Chips**
- Pre-defined filter buttons:
  - `GGUF` (default on)
  - `Vision`
  - `Reasoning`
  - `Unsloth`
- Multiple filters can be active (AND logic)

**3. Sort Selector**
- Dropdown: `Most Downloads`, `Most Likes`, `Trending`, `Recently Updated`
- Default: `Most Downloads`

**4. Results Grid/List**
- Shows model cards with:
  - Model name (author/repo format)
  - Author name
  - Download count + Like count
  - Quantization variants available (chips: Q4_K_M, Q6_K, etc.)
  - Last updated date
  - Tags (scrollable)

**5. Model Detail Expansion**
- Click card to expand
- Shows full file list with sizes
- Each file is a download button
- Shows model description/card text

### Feature 2: Model Download Manager

#### Download Queue
- List of active/in-progress downloads
- Shows:
  - Model name + file
  - Progress bar (percentage + MB downloaded / total MB)
  - Download speed (MB/s)
  - ETA
  - Cancel button
- Persists across page navigation (stored in component state)

#### Download Resume
- Use HTTP Range headers for resume
- Store downloaded bytes in temp file
- Verify integrity on completion (SHA256 from LFS metadata)

#### Download Location
- Default: `~/models/`
- Configurable in settings
- File naming: `{modelName}-{quantization}.gguf`

### Feature 3: Auto-Create Preset

After download completes:
- Prompt user: "Create a preset for this model?"
- If yes, open preset creation form with:
  - Model path pre-filled
  - Auto-detect context size from model metadata if available
  - Auto-detect vision capability (mmproj files)
  - User can set label, description, tuning params

---

## UI/UX Design

### Layout
```
┌─────────────────────────────────────────────────────────────┐
│ 🤖 HuggingFace Models                               [Search] │
├─────────────────────────────────────────────────────────────┤
│ Filters: [GGUF] [Vision] [Reasoning] [Unsloth]  Sort: [▼] │
├─────────────────────────────────────────────────────────────┤
│ ┌─────────────────────────────────────────────────────────┐ │
│ │ unsloth/Qwen3.5-9B-GGUF                    ⬇ 916K ★ 512 │ │
│ │ Author: unsloth              Updated: 2026-04-16        │ │
│ │ [Q4_K_M] [Q6_K] [Q8_0] [BF16] +5 more                 │ │
│ └─────────────────────────────────────────────────────────┘ │
│ ┌─────────────────────────────────────────────────────────┐ │
│ │ HauhauCS/Qwen3.5-9B-Uncensored         ⬇ 997K ★ 1150  │ │
│ │ ...                                                    │ │
│ └─────────────────────────────────────────────────────────┘ │
├─────────────────────────────────────────────────────────────┤
│ Downloads                                                │
│ ┌─────────────────────────────────────────────────────────┐ │
│ │ Qwen3.5-9B-Q4_K_M.gguf  ████████░░░░░░░  67% 3.6MB/s  │ │
│ └─────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────┘
```

### Interaction Flows

**Search Flow:**
1. User types in search bar
2. After 300ms debounce, API call fires
3. Results appear in grid
4. User can click to expand for details

**Download Flow:**
1. User expands model card
2. User clicks download button on desired quantization
3. Download starts, progress shown in download queue
4. On complete, toast notification + "Create Preset?" prompt

**Preset Creation Flow:**
1. User clicks "Create Preset"
2. Modal opens with pre-filled data
3. User adjusts label/description if desired
4. User saves → preset available in model selector

---

## Technical Design

### Frontend Components (React)

```typescript
// New components to create:
components/
├── settings/
│   ├── HuggingFaceModels.tsx    # Main container
│   ├── HFSearchBar.tsx         # Search input
│   ├── HFFilterChips.tsx       # Filter buttons
│   ├── HFSortSelect.tsx        # Sort dropdown
│   ├── HFModelCard.tsx         # Single model card
│   ├── HFModelDetail.tsx        # Expanded detail view
│   └── HFDownloads.tsx          # Download queue
```

### State Management
- Local React state for search results, filters, download queue
- No persistent state needed (search is stateless)
- Downloads tracked in component state (ephemeral)

### Backend API Routes

```typescript
// New server routes
server/src/routes/
├── huggingface.ts           # HF API proxy + model management

// Endpoints:
// GET /api/huggingface/search?search=&filters=&sort=&limit=
//   → Proxies to HF API, returns filtered/searched models
// GET /api/huggingface/models/:id
//   → Returns full model details from HF
// GET /api/huggingface/download/:author/:repo/:filename
//   → Initiates download (returns redirect URL for frontend to follow)
// POST /api/huggingface/presets
//   → Creates preset from downloaded model
```

### API Response Types

```typescript
interface SearchResponse {
  models: HFModelSummary[];
  hasMore: boolean;
}

interface HFModelSummary {
  id: string;
  author: string;
  downloads: number;
  likes: number;
  tags: string[];
  pipelineTag: string;
  updatedAt: string;
  quantizations: string[];  // Extracted from filenames
}

interface DownloadStatus {
  id: string;
  modelId: string;
  filename: string;
  totalBytes: number;
  downloadedBytes: number;
  status: 'pending' | 'downloading' | 'paused' | 'complete' | 'error';
  speedBps: number;
  error?: string;
}
```

### Download Implementation

```typescript
// Use Bun's fetch with range support for resume
const response = await fetch(downloadUrl, {
  headers: {
    'Range': `bytes=${downloaded}-`,
    'Accept-Encoding': 'identity',
  }
});

// Stream to file with progress tracking
// Use sha256 from LFS metadata to verify
```

---

## GGUF File Variants

### Common Naming Patterns
```
{ModelName}-{Quantization}.gguf
{mmproj,mmproj-F16,mmproj-F32,mmproj-BF16}.gguf  # Vision projection files
```

### Vision Models
Models with `pipeline_tag: "image-text-to-text"` support image input.
- Require `mmproj` file alongside main model
- Unsloth provides pre-extracted mmproj files

### Recommended Downloads by Use Case

| Use Case | Recommended Model | Quantization | Size |
|----------|-----------------|--------------|------|
| Fast/CI | unsloth/Qwen3.5-9B-GGUF | Q4_K_M | 5.4GB |
| Balanced | unsloth/Qwen3.5-9B-GGUF | Q6_K | 7.1GB |
| High Quality | unsloth/Qwen3.5-9B-GGUF | Q8_0 | 9.1GB |
| Large/Research | unsloth/Qwen3.5-35B-A3B-GGUF | Q4_K_M | 19GB |
| Vision | unsloth/Qwen3.5-9B-GGUF + mmproj | Q4_K_M | 6.3GB |

---

## Data Flow

```
User Input (search query)
        │
        ▼
┌───────────────────┐
│ HFSearchBar        │  (debounced)
└─────────┬─────────┘
          │ /api/huggingface/search?search=Qwen&filter=gguf
          ▼
┌───────────────────┐
│ Server Route      │  (proxy to HF API, add caching)
│ huggingface.ts    │
└─────────┬─────────┘
          │
          ▼
    HuggingFace API
          │
          ▼
┌───────────────────┐
│ Frontend State    │  (models[], loading, error)
│ HFModelCard[]     │
└───────────────────┘

User clicks download
          │
          ▼
┌───────────────────┐
│ Frontend          │  (fetch with Range for resume)
│ HFDownloads        │
└─────────┬─────────┘
          │
          ▼ (on complete)
┌───────────────────┐
│ Preset Creation   │  (prompt user, open modal)
│ Modal             │
└───────────────────┘
```

---

## Out of Scope (v1)

- HF authentication / gated model access
- Model ratings/reviews
- Favorites/watchlist persistence
- Automatic model updates
- Direct mmproj download (can be separate enhancement)

---

## Dependencies

### No New Dependencies
- Uses existing `fetch` (Bun built-in) for HTTP
- Uses existing React state management
- No new npm packages needed

### Optional Enhancement
- `hf-transfer` Rust tool for faster downloads (installed separately)
- Would require detection + fallback to curl/wget

---

## Migration/Compatibility

- Existing model presets work unchanged
- New presets created via this flow are additive
- No breaking changes to existing functionality

---

## Implementation Notes

### Caching
- Cache HF API responses for 5 minutes (avoid rate limits)
- Cache key: search query + filters + sort + limit

### Rate Limiting
- HF API: 3000 requests/minute for resolution
- Implement request throttling if needed
- Show user-friendly error if rate limited

### Error Handling
- Network errors: show retry button
- HF API errors: show HF status page link
- Download failures: allow retry with resume
- Invalid model (no GGUF files): show "No GGUF files available"

### Performance
- Lazy load model details (expand to see files)
- Virtual scrolling for long result lists
- Debounce search input

---

## Testing Checklist

- [ ] Search returns results for valid query
- [ ] Search returns empty state for no results
- [ ] Filter chips filter results correctly
- [ ] Sort options change result order
- [ ] Download starts and shows progress
- [ ] Download can be cancelled
- [ ] Download resumes after page refresh (temp storage)
- [ ] Completed download shows in preset creation flow
- [ ] Preset created successfully appears in model selector
- [ ] Error states display appropriate messages
- [ ] Rate limit error handled gracefully
