# Sub-Agent Capability Delegation

**Date:** 2026-03-28
**Status:** Implemented
**Author:** Claude + ishevchenko

## Problem

The active LLM model may lack capabilities that are available elsewhere in the infrastructure. The most pressing example: when a non-vision model is active (e.g., MoE 35B Q3_K_S, OmniCoder-9B), the user cannot use image analysis at all -- the frontend blocks the upload and the backend rejects it. But vision-capable models exist on both melmbox (Ollama) and remote APIs.

More generally, the system has access to a heterogeneous set of models with different strengths (vision, long context, specialized reasoning, code generation), but the primary model can only use its own capabilities. There is no mechanism for the primary model to delegate a subtask to a more capable model.

### Current Behavior

1. **Frontend**: `ChatInput.tsx` checks `presetSupportsVision` and blocks image submission with a warning
2. **Backend**: `fileUploadService.checkVisionSupport()` returns `supported: false`, route returns 400
3. **Fallback**: `fallbackRouter.ts` strips images on remote API failure (`stripImageContent`), but this loses the image entirely
4. **No delegation**: The primary model has no way to say "I can't see this image, but I know who can"

### Impact

- Users must manually switch models to use vision, then switch back -- disrupting their workflow
- The MoE 35B is the best model for complex reasoning/coding but has no vision
- Remote 397B models have vision but may be rate-limited or slow
- The local 9B models have vision but are less capable for complex tasks
- Users lose context when switching models mid-conversation

## Solution

Implement a **tool-based sub-agent system** where the primary model can delegate capability-specific tasks to other models via tool calls. The sub-agent runs a single-shot inference request and returns the result as a tool response -- fitting seamlessly into the existing multi-round orchestration loop.

### Core Principle

> A sub-agent is just a tool that calls another LLM.

This means:
- No new orchestration infrastructure needed
- Existing approval flow, telemetry, context management all work unchanged
- The primary model controls what to ask and how to use the result
- The sub-agent has no tool access itself -- it's a pure inference call

### Architecture Diagram

```
User sends image + "what's in this photo?"
    │
    ▼
┌─────────────────────────────────────────────┐
│  Primary Model (MoE 35B, no vision)         │
│  Sees: uploadedImagePath in tool context    │
│  Decides: I need vision → call analyze_image│
└──────────────┬──────────────────────────────┘
               │ tool call
               ▼
┌─────────────────────────────────────────────┐
│  analyze_image tool                         │
│  1. Read image from disk                    │
│  2. Base64-encode                           │
│  3. Build vision message                    │
│  4. Call vision endpoint (fallback chain)   │
│  5. Return text description                 │
└──────────────┬──────────────────────────────┘
               │ tool result
               ▼
┌─────────────────────────────────────────────┐
│  Primary Model continues                    │
│  Uses image description to answer user      │
└─────────────────────────────────────────────┘
```

### Endpoint Fallback Chain (Vision)

```
1. melmbox Ollama vision model (e.g. gemma3:4b)     ← preferred (local, fast)
2. Remote API with vision (Synthetic Qwen3.5-397B)        ← fallback
3. Error: "No vision-capable model available"
```

Note: The local ik_llama.cpp model is not in the fallback chain because `analyze_image` is only injected when `!preset.vision` — if the active preset had vision, the model would process the image directly without needing this tool.

## Design Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Architecture | Tool-based delegation | Fits existing orchestrator loop, no new infrastructure, existing approval/telemetry/context management all work |
| Scope | Phase 1: vision only | Most requested capability gap, cleanest use case, validates the pattern |
| Tool injection | Conditional (only when model lacks capability) | Avoids unnecessary indirection when model can handle it natively |
| Sub-agent model | Single-shot inference, no tools | Keep sub-agent simple -- it answers one question, doesn't need its own tool loop |
| Image passing | Read from disk (uploadedImagePath) | Image already persisted by fileUploadService, no need to re-upload |
| Frontend change | Allow uploads for non-vision models | Remove the block, add "vision delegated" indicator |
| Service pattern | Extend RemoteServiceClient (like summarizer) | Consistent with existing melmbox integration pattern |
| VRAM management | Unload after idle timeout (like LTX) | Prevents VRAM contention with embedding/summarizer models |

## Phase 1: Vision Sub-Agent

### New Files

| File | Purpose |
|------|---------|
| `server/src/services/visionAgent.ts` | Vision sub-agent service client (Ollama + remote fallback) |
| `server/src/tools/analyzeImage.ts` | Tool implementation (reads image, calls visionAgent, returns description) |
| `server/src/config/toolDefs/subagent.ts` | Tool definition for `analyze_image` |

### Modified Files

| File | Change |
|------|--------|
| `server/src/services/toolRouter.ts` | Inject `analyze_image` when active preset lacks vision |
| `server/src/routes/chat.ts` | Allow image uploads for non-vision models (save to disk, pass path) |
| `src/components/chat/ChatInput.tsx` | Remove vision block, add "delegated" indicator |
| `server/src/config/toolDefs/index.ts` | Export new sub-agent tool definitions |
| `server/src/services/commandRisk.ts` | Add `analyze_image` risk tier (read) |
| `CLAUDE.md` | Document new tool, sub-agent architecture |

### visionAgent.ts Design

```typescript
class VisionAgentClient extends RemoteServiceClient {
  /**
   * Analyze an image using a vision-capable model.
   *
   * Fallback chain:
   * 1. melmbox Ollama vision model (gemma3:4b)
   * 2. Remote API with vision (Synthetic 397B)
   * 3. null (caller handles error)
   */
  async analyzeImage(
    imagePath: string,
    prompt: string,
    maxTokens?: number,
  ): Promise<string | null>;
}
```

**Key behaviors:**
- Reads image from disk, validates it exists
- Base64-encodes and builds OpenAI vision message format: `[{ type: "text", text: prompt }, { type: "image_url", image_url: { url: "data:image/...;base64,..." } }]`
- Sends to vision endpoint with timeout (15s for Ollama, 30s for remote)
- Strips thinking blocks from response (reuse `stripThinkingBlock` from summarizer)
- Returns text content or null on failure

**Ollama vision request format:**
```json
{
  "model": "gemma3:4b",
  "messages": [
    {
      "role": "user",
      "content": [
        { "type": "text", "text": "Describe what you see in this image." },
        { "type": "image_url", "image_url": { "url": "data:image/png;base64,..." } }
      ]
    }
  ],
  "stream": false,
  "temperature": 0.3,
  "max_tokens": 1024
}
```

### analyzeImage.ts Design

```typescript
registerTool("analyze_image", async (args, context) => {
  const prompt = String(args.prompt ?? "Describe this image in detail.");

  // Resolve image path: explicit arg > uploaded image > error
  const imagePath = String(args.image_path ?? "") || context.uploadedImagePath;
  if (!imagePath) return "Error: no image available. Ask the user to upload an image.";

  // Validate path exists and is within allowed directories
  // (reuse validatePath from pathGuard)

  context.onProgress?.("Analyzing image with vision model...");

  const description = await visionAgent.analyzeImage(imagePath, prompt);
  if (!description) return "Error: no vision-capable model available. Try switching to a vision model.";

  return description;
});
```

### Tool Definition

```typescript
{
  name: "analyze_image",
  description:
    "Analyze an image using a vision-capable AI model. Use this when the user uploads or " +
    "references an image and you need to understand its contents. The image is processed by " +
    "a separate vision model and a text description is returned. " +
    "Use the uploaded image (no image_path needed) unless analyzing a specific file.",
  parameters: {
    type: "object",
    properties: {
      prompt: {
        type: "string",
        description:
          "What to analyze or describe about the image. Default: general description. " +
          "Be specific: 'read the text in this screenshot', 'describe the UI layout', " +
          "'identify the error message', etc.",
      },
      image_path: {
        type: "string",
        description: "Path to image file on disk. Omit to use the uploaded image.",
      },
    },
  },
  riskTier: "read",
}
```

### Tool Router Changes

```typescript
// In selectTools() or tool group definitions:
// Inject vision delegation tool when model lacks native vision
const SUB_AGENT_TRIGGERS = [
  /image|photo|picture|screenshot|screen\s*shot|visual|diagram|chart|graph|logo|icon|ui\s*design/i,
];

// Only inject when:
// 1. Active preset does NOT have vision
// 2. Message contains image-related keywords OR uploadedImagePath is set
if (!activePreset?.vision && (hasImageKeyword || uploadedImagePath)) {
  tools.push(ANALYZE_IMAGE_TOOL);
}
```

### Upload Route Changes

Current flow in `chat.ts`:
```typescript
// Before (blocks non-vision models):
const visionCheck = checkVisionSupport(model);
if (visionCheck && !visionCheck.supported) {
  return c.text(`Model "${visionCheck.presetLabel}" does not support vision`, 400);
}
```

New flow:
```typescript
// After (allows upload, routes to native vision or tool delegation):
const visionCheck = checkVisionSupport(model);
const nativeVision = visionCheck?.supported ?? false;

if (nativeVision) {
  // Existing path: include image_url content parts in messages
  messages.push({ role: "user", content: [textPart, imagePart] });
} else {
  // Delegation path: save image to disk, include text-only message
  // uploadedImagePath is already set from processUploadedFile()
  messages.push({ role: "user", content: userMessage +
    "\n\n[An image was uploaded and saved to disk. Use the analyze_image tool to examine it.]" });
}
```

### Frontend Changes

**ChatInput.tsx:**
- Remove the vision capability block (the one that prevents submission)
- Add a subtle indicator when vision will be delegated: e.g., a small badge or tooltip "Vision: delegated" vs "Vision: native"
- Keep file validation (size, type) unchanged

### Risk Tier

`analyze_image` → `"read"` tier (auto-approved):
- It only reads an image from disk and sends it to a model
- No filesystem writes, no network mutations
- Similar risk profile to `web_scrape` or `query_url`

### VRAM Management (melmbox)

The vision model on melmbox needs VRAM coordination with existing models:
- Embedding model (pplx-embed, ~0.6GB) -- always loaded
- Summarizer (qwen3:8b, ~5GB) -- loaded on demand
- Vision model (gemma3:4b, ~5GB) -- loaded on demand
- LTX/ComfyUI -- unloads Ollama models when active

**Strategy:** Let Ollama handle model scheduling natively (it already does LRU eviction). The vision model will load on first call and stay warm for subsequent calls. If LTX needs VRAM, Ollama models are unloaded via the existing `ltxService.ts` pattern.

### Timeouts

| Endpoint | Timeout | Rationale |
|----------|---------|-----------|
| Ollama vision | 60s | Single timeout covering both warm and cold (model loading) cases |
| Remote API | 30s | Network latency + inference time |

The Ollama timeout is intentionally high to cover cold starts where the model needs to be loaded into VRAM (~5GB). Warm requests typically complete in 3-8s. An `AbortSignal` from the round abort controller is threaded through so user-initiated aborts cancel the request immediately.

### Error Messages

| Scenario | Tool returns |
|----------|-------------|
| No image path | `"Error: no image available. Ask the user to upload an image."` |
| Path doesn't exist | `"Error: image file not found at <path>."` |
| All endpoints failed | `"Error: no vision-capable model is currently available. The melmbox vision model may be offline and no remote fallback is configured."` |
| Timeout | `"Error: vision analysis timed out. The image may be too large or the vision model is overloaded."` |

## Phase 2: Generic Capability Routing (Future)

Once the vision pattern is validated, generalize to a capability registry:

```typescript
interface SubAgentCapability {
  id: string;                    // "vision", "long-context", "code-specialist"
  endpoints: SubAgentEndpoint[]; // Fallback chain
  toolName: string;              // "analyze_image", "analyze_document", etc.
  triggers: RegExp[];            // When to inject the tool
  condition: (preset: ModelPreset) => boolean; // When the active model lacks this
}

interface SubAgentEndpoint {
  type: "ollama" | "remote" | "local";
  model: string;
  baseUrl: string;
  timeoutMs: number;
  priority: number;
}
```

### Potential Phase 2 Capabilities

| Capability | Tool | Condition | Endpoint |
|------------|------|-----------|----------|
| Vision | `analyze_image` | `!preset.vision` | Ollama qwen2.5-vl, Synthetic 397B |
| Long document | `analyze_document` | `preset.contextSize < 32768` | Remote 128K+ model |
| Code review | `review_code` | Model is non-coding specialist | Remote code model |
| Web rendering | `render_page` | Always (specialized) | Headless browser + vision model |

## Testing Plan

### Unit Tests

- [ ] `visionAgent.test.ts`: Mock Ollama/remote endpoints, test fallback chain, timeout handling, base64 encoding
- [ ] `analyzeImage.test.ts`: Test path validation, prompt defaults, error messages
- [ ] `toolRouter.test.ts`: Verify `analyze_image` injected only when vision is missing

### Integration Tests

- [ ] Upload image with non-vision model active → tool injected, sub-agent called, description returned
- [ ] Upload image with vision model active → direct vision processing, no tool injection
- [ ] melmbox offline → remote fallback used
- [ ] All endpoints offline → graceful error message

### Manual Tests

- [ ] Send image to MoE 35B (no vision) → model calls analyze_image → user gets description
- [ ] Send image to Qwen3.5-9B Q8 (has vision) → direct vision, no delegation
- [ ] Send screenshot + "read the error message" → targeted prompt produces focused analysis
- [ ] VRAM pressure test: run vision + embedding + summarizer concurrently on melmbox

## Infrastructure Prerequisites

1. **Pull vision model on melmbox:** `ollama pull gemma3:4b` (~4.4GB)
2. **Verify Ollama vision API:** Test that melmbox Ollama handles the OpenAI vision message format
3. **No new servers or services needed** -- everything routes through existing Ollama or remote APIs

## Open Questions

1. ~~**Should the sub-agent support multi-turn?**~~ **Resolved:** The tool can be called multiple times within the orchestrator's 10-round loop. The model can call `analyze_image` with different prompts on the same image, effectively enabling multi-turn analysis without any special infrastructure.

2. **Image caching:** Should we cache vision analysis results for the same image across tool calls? The image is already on disk -- could hash it and cache the description.

3. **Model selection UI:** Should the user be able to configure which model is used for vision delegation? Or is the automatic fallback chain sufficient?

4. **Multiple images:** Current upload flow supports one image per message. Should the sub-agent handle multiple images in a single call?

5. **Video frames:** The system already has `generate_video`. Should `analyze_image` also support video frame extraction for "describe what happens in this video"?
