# llama.cpp Integration Gap Report

**Generated**: 2026-03-10
**Updated**: 2026-03-10 (post-implementation)
**Scope**: Compare llama.cpp documented capabilities vs Bonobo Terminal server features
**llama.cpp source**: ~/llama.cpp (latest)
**Bonobo Terminal**: ~/terminal-assistant/server

> **Implementation note**: Items #1 (thinking budget), #2 (sampling params), #4 (auto-parser), and #5 (router mode) from the Priority Recommendations have been implemented. See `docs/llm-features-implementation.md` for details.

---

## Legend

| Status | Meaning |
|--------|---------|
| INTEGRATED | Feature is used in our server |
| ALTERNATIVE | We built a different approach to achieve the same goal |
| NOT INTEGRATED | Feature exists in llama.cpp but we don't use it |
| N/A | Feature isn't relevant to our use case |

---

## 1. CORE SERVER API

| llama.cpp Feature | Status | Notes |
|---|---|---|
| `/v1/chat/completions` (streaming) | INTEGRATED | Primary endpoint. SSE streaming with `stream: true` |
| `/v1/chat/completions` (non-streaming) | INTEGRATED | Used for `chatCompletion()` follow-ups |
| `/v1/models` | INTEGRATED | Proxied via `GET /api/models` |
| `/v1/completions` (raw text) | NOT INTEGRATED | We only use chat completions, not raw text |
| `/v1/embeddings` | NOT INTEGRATED | Could enable local RAG. See Section 8 |
| `/reranking` | NOT INTEGRATED | Semantic result reranking. Low priority |
| `/health` | INTEGRATED | Health-check polling (2s interval) |
| `/metrics` (Prometheus) | NOT INTEGRATED | Server monitoring. See Section 7 |
| `/slots` (slot monitoring) | NOT INTEGRATED | KV cache slot inspection |
| Anthropic Messages API | NOT INTEGRATED | Alternative API format. Not needed |

---

## 2. SAMPLING PARAMETERS

| llama.cpp Parameter | Status | Our Value | Notes |
|---|---|---|---|
| `temperature` | INTEGRATED | 0.7 default, per-request | User-configurable via API |
| `max_tokens` | INTEGRATED | 2048 (hardcoded) | Could be user-configurable |
| `stream` | INTEGRATED | Always true | Non-streaming also supported |
| `stream_options.include_usage` | INTEGRATED | Always true | Token counting |
| `grammar` (GBNF) | INTEGRATED | Optional pass-through | Used for structured output |
| `top_k` | NOT INTEGRATED | llama.cpp default (40) | Sampling diversity control |
| `top_p` | INTEGRATED | Per-request, 0–1 | Nucleus sampling, optional |
| `min_p` | INTEGRATED | Per-request, 0–1 | Minimum probability threshold, optional |
| `repeat_penalty` | INTEGRATED | Per-request, 0–3 | Repetition suppression, optional |
| `presence_penalty` | NOT INTEGRATED | llama.cpp default (0.0) | Topic diversity |
| `frequency_penalty` | NOT INTEGRATED | llama.cpp default (0.0) | Word frequency penalty |
| `mirostat` | NOT INTEGRATED | — | Adaptive sampling algorithm |
| `mirostat_tau` / `mirostat_eta` | NOT INTEGRATED | — | Mirostat parameters |
| `seed` | INTEGRATED | Per-request, integer | Reproducible sampling, optional |
| `stop` sequences | NOT INTEGRATED | — | Custom stop tokens |
| `logit_bias` | NOT INTEGRATED | — | Per-token probability adjustment |
| `logprobs` / `top_logprobs` | NOT INTEGRATED | — | Token probability inspection |
| `n_predict` | NOT INTEGRATED | — | Alternative to max_tokens |
| `tfs_z` (tail-free sampling) | NOT INTEGRATED | — | Alternative sampling method |
| `typical_p` | NOT INTEGRATED | — | Locally typical sampling |
| `dry_multiplier` / `dry_*` | NOT INTEGRATED | — | DRY repetition penalty |
| `dynatemp_range` / `dynatemp_exponent` | NOT INTEGRATED | — | Dynamic temperature |
| `xtc_probability` / `xtc_threshold` | NOT INTEGRATED | — | XTC sampling |
| `penalty_last_n` | NOT INTEGRATED | — | Penalty window size |
| `n_probs` | NOT INTEGRATED | — | Return top-N token probabilities |
| `samplers` (ordering) | NOT INTEGRATED | — | Custom sampler chain ordering |

**Assessment**: ~~We rely entirely on llama.cpp's built-in defaults for all sampling parameters except temperature and max_tokens.~~ **UPDATED**: `top_p`, `min_p`, `repeat_penalty`, and `seed` are now exposed as optional per-request parameters in both `/api/chat` and `/api/chat/upload` routes. Validated via Zod (JSON) and `clamp()` (FormData). Remaining parameters (`top_k`, `presence_penalty`, `frequency_penalty`, `mirostat`, etc.) use llama.cpp defaults.

---

## 3. TOOL CALLING / FUNCTION CALLING

| llama.cpp Feature | Status | Notes |
|---|---|---|
| OpenAI `tools` parameter | INTEGRATED | Native tool calling via auto-parser when model supports it; XML fallback otherwise |
| Native function calling (Llama 3.1, Functionary, etc.) | INTEGRATED | Runtime detection via `/props` endpoint — works with any model that has tool-use chat template |
| Generic tool call handler | INTEGRATED | StreamInterceptor handles both native `delta.tool_calls` and XML `<tool_call>` parsing |
| Parallel tool calling | NOT INTEGRATED | llama.cpp supports it but we execute tools sequentially |
| Auto-parser (180+ templates) | INTEGRATED | Enabled via `--jinja` + `nativeToolCalling` preset flag. Runtime check confirms model support |
| `tool_choice` parameter | NOT INTEGRATED | Force specific tool or "auto"/"none" |
| `parallel_tool_calls` parameter | NOT INTEGRATED | Enable/disable parallel calls |

**Assessment**: ~~Our XML parsing approach works well for Qwen3.5 but is model-specific.~~ **UPDATED**: Native tool calling via the auto-parser is now integrated. When the model's chat template includes tool-use support (detected at runtime via `/props`), tools are passed through the OpenAI API body and the auto-parser handles format detection. The XML injection path remains as a fallback for models without native support. Parallel tool calling could still speed up multi-tool operations.

---

## 4. SPECULATIVE DECODING

| llama.cpp Feature | Status | Notes |
|---|---|---|
| `--spec-type ngram-mod` | INTEGRATED | Used in all presets |
| `--draft 24` (draft-max) | INTEGRATED | 24 tokens max draft |
| Draft model (`--model-draft`) | NOT INTEGRATED | Small model generates drafts verified by main model. Could be faster than n-gram for some workloads |
| `--draft-min` | NOT INTEGRATED | Minimum draft tokens (default: 1) |
| `--spec-ngram-size-n` / `-m` | NOT INTEGRATED | N-gram size tuning (default: 4) |
| N-gram cache | INTEGRATED | Via ngram-mod (hash pool variant) |
| Lookahead decoding | NOT INTEGRATED | Alternative to speculative. Research-grade |
| Statistics output | NOT INTEGRATED | Acceptance rates, tokens generated vs accepted |

**Assessment**: We use the fastest speculative variant (ngram-mod). Draft model speculation could yield better results with a 0.5B draft model but adds memory overhead. Current setup is well-optimized. The `--draft-min` parameter could be tuned for better throughput.

---

## 5. CONTEXT & MEMORY MANAGEMENT

| llama.cpp Feature | Status | Notes |
|---|---|---|
| `-c` (context size) | INTEGRATED | 131072 in all presets |
| `--no-context-shift` | INTEGRATED | Disabled in all presets |
| Context shift (KV cache shift) | DISABLED | We handle context overflow via message trimming instead |
| `--cache-type-k` / `--cache-type-v` | INTEGRATED | q4_0 for both (saves VRAM) |
| Flash attention (`-fa`) | INTEGRATED | Enabled in all presets |
| Prompt caching | NOT INTEGRATED | Server-side prompt reuse across requests. Could save significant time for system prompts that don't change |
| KV cache defragmentation | NOT INTEGRATED | Auto-managed by server when needed |
| KV cache checkpoints | NOT INTEGRATED | Save/restore cache state for branching conversations |
| `--slot-save-path` | NOT INTEGRATED | Persist KV cache to disk for fast resume |
| `-np` (parallel slots) | INTEGRATED | Set to 1 (single user). Could enable multi-user |
| `--cont-batching` | NOT INTEGRATED | Continuous batching for multi-user. Only relevant if -np > 1 |
| RoPE scaling (YaRN, linear) | NOT INTEGRATED | Context length extension beyond training. Not needed at 131k |

**Assessment**: Context shift is disabled in favor of our own message trimming — this is the right choice since it gives us more control over what's preserved. Prompt caching would be valuable: our system prompt is large and changes rarely. KV cache checkpoints could enable branching conversations.

---

## 6. MULTIMODAL SUPPORT

| llama.cpp Feature | Status | Notes |
|---|---|---|
| Image input (vision) | INTEGRATED | `/chat/upload` route supports JPEG, PNG, WebP, GIF. Base64 encoded in OpenAI vision format |
| `--mmproj` (multimodal projector) | NOT INTEGRATED | Need separate projector model file for vision models |
| Audio input | NOT INTEGRATED | Experimental in llama.cpp (Ultravox, Qwen2-Audio) |
| `--image-min-tokens` / `--image-max-tokens` | NOT INTEGRATED | Control image token budget |
| Multiple images per message | NOT INTEGRATED | Our schema only allows 1 file per upload |
| Video input | NOT INTEGRATED | Not supported in llama.cpp either |
| TTS (text-to-speech) | NOT INTEGRATED | llama.cpp has TTS support. Could add voice output |

**Assessment**: We have basic vision support but it's unclear if the current model (Qwen3.5-9B) includes a multimodal projector. If using a vision model, we'd need to add `--mmproj` to the preset. Audio input and TTS are experimental but interesting for a terminal assistant. Multiple image support would be easy to add.

---

## 7. MONITORING & OBSERVABILITY

| llama.cpp Feature | Status | Notes |
|---|---|---|
| `/health` endpoint | INTEGRATED | Health check polling |
| `/metrics` (Prometheus) | NOT INTEGRATED | Rich metrics: tokens/sec, cache usage, queue depth, etc. |
| `/slots` endpoint | NOT INTEGRATED | Inspect KV cache state per slot |
| `stream_options.include_usage` | INTEGRATED | Token counting per request |
| Speculative decoding stats | NOT INTEGRATED | Acceptance rate, draft efficiency |
| `--verbose` / `--log-*` flags | NOT INTEGRATED | Detailed server-side logging |

**Assessment**: We have basic health + usage tracking. Prometheus metrics would enable dashboards, alerting, and performance analysis. The `/slots` endpoint could help debug context-related issues. Low priority but valuable for production deployment.

---

## 8. EMBEDDINGS & RAG

| llama.cpp Feature | Status | Notes |
|---|---|---|
| `/v1/embeddings` endpoint | NOT INTEGRATED | Generate vector embeddings locally |
| `--embedding` flag | NOT INTEGRATED | Enable embedding mode on server |
| Pooling strategies (mean/cls/last/rank) | NOT INTEGRATED | Different strategies for different tasks |
| Normalization options | NOT INTEGRATED | Euclidean, taxicab, L-p norm |
| Batch embedding | NOT INTEGRATED | Multiple texts in one request |

**Assessment**: This is the single biggest missed opportunity. With local embeddings we could build local RAG without external services — semantic code search, conversation memory, document retrieval. Currently our memory uses MindBase (remote), but local embeddings via llama-server would be faster and more private. However, running embeddings on the same GPU as generation could cause contention.

---

## 9. QUANTIZATION & MODEL MANAGEMENT

| llama.cpp Feature | Status | Notes |
|---|---|---|
| Pre-quantized models (Q4_K_M, Q6_K, Q8_0) | INTEGRATED | 3 presets for different quality/speed tradeoffs |
| `llama-quantize` tool | N/A | Used offline, not at runtime |
| Importance matrix (`--imatrix`) | N/A | Used during quantization, not at runtime |
| Model conversion (HF → GGUF) | N/A | Used offline |
| Re-quantization | N/A | Used offline |
| GGUF file splitting | N/A | For models that exceed filesystem limits |

**Assessment**: We use 3 well-chosen quantization levels. Quantization tooling is offline-only and not relevant for runtime integration.

---

## 10. ADVANCED FEATURES

| llama.cpp Feature | Status | Notes |
|---|---|---|
| LoRA adapters (`--lora`) | NOT INTEGRATED | Fine-tuning adapters for behavior customization without full model retrain |
| Control vectors (`--control-vector`) | NOT INTEGRATED | Steer model behavior (more helpful, less verbose, etc.) |
| Router mode (`--models-preset` + INI) | INTEGRATED | Multi-model routing via `LLAMA_ROUTER_MODE=1`. Model swap via API call, no restart |
| Jinja template engine (`--jinja`) | INTEGRATED | Enabled in all presets |
| Reasoning format (`--reasoning-format`) | INTEGRATED | Set to "deepseek" for thinking tokens |
| `--no-context-shift` | INTEGRATED | Prevents automatic context truncation |
| GPU offloading (`-ngl`) | INTEGRATED | 999 (all layers) |
| Thread control (`-t`) | INTEGRATED | 2 threads per preset |
| SSL/TLS support | NOT INTEGRATED | HTTPS for llama-server. Not needed for localhost |
| Docker deployment | NOT INTEGRATED | Using direct binary execution |
| RPC (remote procedure call) | NOT INTEGRATED | Distribute inference across machines |
| Batched inference | NOT INTEGRATED | Process multiple prompts simultaneously |
| `--alias` (model naming) | NOT INTEGRATED | Custom model name in API responses |
| `--chat-template` override | NOT INTEGRATED | Force a specific chat template |
| `--system-prompt-file` | NOT INTEGRATED | We inject system prompt via API instead |
| Reasoning budget (`--reasoning-budget`) | INTEGRATED | Caps reasoning tokens per turn. `-1` = unlimited, `0` = disabled |
| Prefilling assistant messages | NOT INTEGRATED | Start assistant response with specific text |

**Assessment**: LoRA adapters and control vectors are the most interesting. LoRA could fine-tune the model for terminal-specific tasks. Control vectors could make responses more concise or code-focused. Router mode could eliminate the need for stop/start when swapping models. Thinking budget could prevent the model from spending too many tokens on internal reasoning.

---

## 11. GRAMMAR & STRUCTURED OUTPUT

| llama.cpp Feature | Status | Notes |
|---|---|---|
| GBNF grammar | INTEGRATED | Pass-through support via `grammar` parameter |
| LLGuidance | NOT INTEGRATED | More powerful than GBNF: JSON Schema support, Lark-syntax CFGs. Requires Rust build |
| JSON mode (`response_format: {type: "json_object"}`) | NOT INTEGRATED | Force JSON output without grammar |
| JSON Schema mode (`response_format: {type: "json_schema", ...}`) | NOT INTEGRATED | Force output matching a specific schema |

**Assessment**: We support GBNF pass-through but don't actively use it. JSON Schema mode would be valuable for ensuring structured tool calls. LLGuidance is powerful but requires a Rust-enabled build.

---

## 12. CHAT TEMPLATE & FORMAT

| llama.cpp Feature | Status | Notes |
|---|---|---|
| Jinja templates | INTEGRATED | Enabled via `--jinja` |
| Auto-parser (180+ templates) | INTEGRATED | Runtime detection via `/props`. Native tool calling when model supports it |
| `--reasoning-format deepseek` | INTEGRATED | Thinking token extraction |
| `--chat-template` override | NOT INTEGRATED | Force specific template |
| Chat template debugging tools | NOT INTEGRATED | Template analysis and comparison utilities |

**Assessment**: The auto-parser is significant. It would eliminate our hardcoded `<tool_call>` XML parsing in StreamInterceptor and make the system work with any model, not just Qwen3.5. This is the most impactful unintegrated feature for multi-model support.

---

## PRIORITY RECOMMENDATIONS

### High Priority (significant impact, moderate effort)

1. ~~**Thinking Budget** (`--thinking-budget`)~~ — **DONE**. Implemented as `--reasoning-budget` in model presets. See `llm-features-implementation.md`.

2. ~~**Exposable Sampling Parameters**~~ — **DONE**. `top_p`, `min_p`, `repeat_penalty`, `seed` exposed in both chat API routes with validation.

3. **Prompt Caching** — The system prompt is large (~2000 tokens) and mostly static. Enabling server-side prompt caching could reduce latency significantly. **Effort: Investigation needed**

4. ~~**Auto-Parser Integration**~~ — **DONE**. Native tool calling via auto-parser with runtime `/props` detection. XML fallback preserved.

### Medium Priority (good value, more effort)

5. ~~**Router Mode**~~ — **DONE**. `LLAMA_ROUTER_MODE=1` enables multi-model routing with API-based model swaps.

6. **Local Embeddings for RAG** — Use `/v1/embeddings` for semantic code search and memory. Replace or augment MindBase. **Effort: 1-2 days**

7. **Parallel Tool Calling** — Execute independent tools simultaneously. Would speed up multi-file reads. **Effort: 3-4 hours**

8. **Prometheus Metrics** — Enable `/metrics` and build monitoring dashboard. **Effort: 2-3 hours**

### Low Priority (nice-to-have)

9. **LoRA Adapters** — Fine-tune for terminal tasks. Requires training data and experimentation. **Effort: Days**

10. **Control Vectors** — Behavior steering. Research-grade. **Effort: Hours to try, days to optimize**

11. **Multi-Image Support** — Allow multiple images per message. **Effort: 1-2 hours**

12. **TTS Output** — Voice responses from the assistant. **Effort: 4-6 hours**

13. **Audio Input** — Voice commands. Experimental. **Effort: Days**

14. **Draft Model Speculation** — Use small draft model instead of n-gram. Need 0.5B model. **Effort: 2-3 hours**

15. **JSON Schema Response Format** — Force structured output for tool calls. **Effort: 2-3 hours**

---

## FEATURES WHERE WE BUILT ALTERNATIVES

| llama.cpp Way | Our Alternative | Rationale |
|---|---|---|
| OpenAI `tools` API param | Native + XML fallback | Native tool calling when model supports it; XML injection as fallback |
| Context shift (automatic KV sliding) | Message trimming with group-aware removal | More control over what's kept/removed. Preserves tool call atomicity |
| `/metrics` monitoring | Health check polling + usage tracking | Simpler, sufficient for single-user |
| `--system-prompt-file` | API-injected system prompt with dynamic tools | Allows per-request tool selection and context injection |

---

## FEATURES IRRELEVANT TO OUR USE CASE

| Feature | Why N/A |
|---|---|
| Model conversion (HF → GGUF) | Offline tooling |
| Quantization tools | Offline tooling |
| GGUF file splitting | File management, not runtime |
| Backend docs (CUDA/Metal/Vulkan) | Build-time, not application-level |
| Benchmarking tools | Development/evaluation, not production |
| Perplexity measurement | Model evaluation, not serving |
| SSL/TLS | Localhost-only communication |
| Docker deployment | We run the binary directly |
| RPC (multi-machine) | Single-machine deployment |
| Batched inference | Single-user, single-request |
