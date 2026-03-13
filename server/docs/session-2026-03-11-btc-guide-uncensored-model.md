# Session Log: BTC Trading Guide v3 + Uncensored Model Setup

**Date**: 2026-03-11

---

## Changes Made

### 1. BTC Trading Guide Rewrite (v2 → v3)

**File**: `server/docs/local-llm-btc-trading-guide-v2.md`

The existing guide referenced generic tools (Ollama, LangChain, Backtrader, CCXT) that don't match our actual stack. Rewrote it to be tech-stack specific:

**Before (v2)**: Generic recommendations — Ollama for inference, LangChain for orchestration, Backtrader for backtesting, CCXT library directly.

**After (v3)**:
- References actual components: ik_llama.cpp, Qwen3.5-9B presets, Synthetic API remote routing, native tool calling, melmbox embedding pipeline
- Current Stack Overview table mapping every component to what we actually use
- Three concrete crypto tools integration approaches:
  1. **CCXT MCP Server** (`@mcpfun/mcp-server-ccxt`) — wraps CCXT as MCP tools
  2. **Direct `registerTool()`** — custom tools in `server/src/tools/`
  3. **Technical indicators tool** — ta.js for RSI, MACD, Bollinger Bands
- TypeScript code examples using our actual `registerTool()` pattern
- Model preset examples for FinGPT and QwQ-32B hybrid CPU offloading
- 4-phase implementation roadmap
- 21 verified source URLs (expanded from 13)

### 2. Uncensored Qwen3.5-9B Model

**Downloaded**: `~/models/Qwen3.5-9B-Uncensored-Q8_0.gguf` (8.9 GB)
- Source: [HauhauCS/Qwen3.5-9B-Uncensored-HauhauCS-Aggressive](https://huggingface.co/HauhauCS/Qwen3.5-9B-Uncensored-HauhauCS-Aggressive)
- Q8_0 quantization for maximum quality
- Same Qwen3.5-9B architecture (hybrid DeltaNet + attention, 32 layers, 262K context)
- All existing config flags work identically — no special configuration needed

**Preset added** in `server/src/config/modelPresets.ts`:
```typescript
{
  id: "qwen3.5-9b-uncensored-q8",
  label: "Qwen3.5-9B Uncensored Q8_0",
  description: "Uncensored variant — 0/465 refusals, same quality",
  // ... same flags as qwen3.5-9b-q8
}
```

The model appears in the UI model selector immediately — no restart needed with router mode.

### 3. Memory Updates

Updated `MEMORY.md`:
- Added `qwen3.5-9b-uncensored-q8` preset to the presets list
- Corrected test count: 286 → 307 tests across 18 → 20 files
- Added BTC trading guide and uncensored model sections

---

## Files Modified

| File | Change |
|------|--------|
| `server/docs/local-llm-btc-trading-guide-v2.md` | Complete rewrite to tech-stack-specific v3 |
| `server/src/config/modelPresets.ts` | Added `qwen3.5-9b-uncensored-q8` preset |
| `~/models/Qwen3.5-9B-Uncensored-Q8_0.gguf` | Downloaded 8.9 GB model file |
| `MEMORY.md` | Updated presets, test count, new sections |

## Verification

- TypeScript: `tsc --noEmit` — passes (only pre-existing errors in index.ts, streamInterceptor.ts)
- Tests: 307/307 pass across 20 files
- Model file: verified 8.9 GB at expected path
