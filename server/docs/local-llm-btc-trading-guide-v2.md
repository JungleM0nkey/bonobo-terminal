# BTC Trading Analysis with Bonobo Terminal

*Research compiled: March 2026*
*Replaces: local_llm_btc_trading_guide.md (contained factual errors)*

---

## Executive Summary

This guide covers how to extend the Bonobo Terminal assistant for BTC trading **analysis** using our existing tech stack: ik_llama.cpp, Qwen3.5-9B, the Synthetic API for remote models, native tool calling, and the melmbox embedding/summarization pipeline.

**Key principle:** No LLM reliably predicts BTC prices. LLMs performed poorly on highly volatile assets like BTC and ETH in forecasting benchmarks ([MDPI 2025](https://www.mdpi.com/2674-1032/4/4/53)). Use them as analytical copilots, not oracles.

---

## Current Stack Overview

| Component | What We Use | Details |
|-----------|-------------|---------|
| Inference engine | **ik_llama.cpp** build 4257 | DeltaNet + MoE support, speculative decoding, native tool calling |
| Default model | **Qwen3.5-9B** Q8_0 | 83 t/s GPU, 131K context, thinking tokens, flash attention |
| Remote fallback | **Synthetic API** | Qwen3.5-397B MoE, DeepSeek-V3.2, Kimi-K2.5, GLM-4.7 Flash |
| Embeddings | **Ollama** on melmbox | pplx-embed-v1-0.6b, 1024-dim vectors, ~50ms LAN latency |
| Summarization | **Qwen3 8B** on melmbox | Conversation summarization via /v1/chat/completions |
| Web scraping | **Crawl4AI** on melmbox | Proxy rotation (CA/US/NL), auto-indexing into Meilisearch |
| Tool calling | **Native OpenAI format** | Auto-detected via `/props` endpoint, jinja template support |
| Runtime | **Bun** | TypeScript server, SSE streaming, multi-round tool loops |

---

## The Model We Already Run: Qwen3.5-9B

Qwen3.5-9B is our default local model and is well-suited for trading analysis tasks.

### Verified Benchmarks

| Benchmark | Qwen3.5-9B | GPT-OSS-120B (13x larger) |
|-----------|-----------|---------------------------|
| MMLU-Pro | 82.5 | 80.8 |
| GPQA Diamond | 81.7 | 80.1 |
| IFEval | 91.5 | 88.9 |
| LongBench v2 | 55.2 | 48.2 |
| Tool Calling (V*) | 90.1 / 88.5 | -- |

Source: [HuggingFace Qwen3.5-9B](https://huggingface.co/Qwen/Qwen3.5-9B)

### Architecture

- **Hybrid DeltaNet + Attention**: 8 blocks of [3x Gated DeltaNet + 1x Gated Attention], 32 layers total
- **Context**: 262K native, extendable to 1M+ with YaRN
- **Thinking mode**: Built-in `<think>...</think>` reasoning (deepseek format)
- **Tool calling**: Native support via jinja chat template, 90%+ accuracy on tool calling benchmarks
- **Our config**: flash attention on, q4_0 KV cache, ngram-mod speculative decoding (draft=24)

### Why It Works for Trading Analysis

1. **Tool calling accuracy (90%+)** -- can reliably invoke exchange APIs, web scraping, file I/O
2. **131K context** -- holds extensive OHLCV history, order books, and conversation context
3. **Thinking tokens** -- shows reasoning chain for risk assessment decisions (auditable)
4. **83 t/s at Q8** -- fast enough for interactive analysis sessions
5. **Math reasoning (GPQA 81.7)** -- strong numerical reasoning for indicator calculations

### Known Limitation

Native tool calling + speculative decoding (`--spec-type ngram-mod`) causes crashes in ik_llama.cpp (`Invalid diff: now finding less tool calls!`). Spec decoding is auto-disabled when tools are active in our codebase.

---

## Remote Models via Synthetic API

For tasks requiring deeper reasoning (complex multi-step financial analysis, strategy evaluation), our Synthetic API presets provide access to much larger models without any local hardware changes.

| Preset ID | Model | Active Params | Context | Best For |
|-----------|-------|--------------|---------|----------|
| `synthetic-qwen3.5-397b` | Qwen3.5-397B MoE | 17B | 256K | Heavy financial reasoning, long reports |
| `synthetic-deepseek-v3.2` | DeepSeek-V3.2 | -- | 159K | Top-tier reasoning, code generation |
| `synthetic-kimi-k2.5` | Kimi-K2.5 | 32B active | 256K | General purpose, large context |
| `synthetic-glm-4.7-flash` | GLM-4.7 Flash | -- | 192K | Ultra-cheap ($0.06/M input), bulk analysis |

**Rate limits**: Standard $20/mo = 135 req/5hrs, Pro $60/mo = 1350 req/5hrs. Embeddings and model listing are free.

**Trading analysis routing strategy:**
- **Quick questions** (what's RSI, explain a pattern): Qwen3.5-9B local (free, fast)
- **Deep analysis** (evaluate a strategy, analyze multiple indicators): Synthetic 397B or DeepSeek-V3.2
- **Bulk sentiment processing**: GLM-4.7 Flash (cheapest per token)

---

## Adding Crypto Tools to Bonobo Terminal

Our tool system (`server/src/tools/`) already supports native tool calling. Adding crypto-specific tools follows the same `registerTool()` pattern.

### Option A: CCXT MCP Server (Recommended)

The [mcp-server-ccxt](https://github.com/doggybee/mcp-server-ccxt) package wraps the CCXT library as MCP tools, compatible with our tool calling system.

**What it exposes:**
- `get-ticker` / `batch-get-tickers` -- real-time price data
- `get-ohlcv` -- candlestick history for technical analysis
- `get-orderbook` -- depth data for liquidity analysis
- `get-trades` -- recent trade history
- `account-balance` -- portfolio state (requires exchange API keys)
- `place-market-order` / `place-limit-order` -- execution (requires keys)

**Supports:** 20+ exchanges including Binance, Coinbase, Kraken via CCXT unified API.

**Installation:**
```bash
npm install -g @mcpfun/mcp-server-ccxt
```

Source: [GitHub mcp-server-ccxt](https://github.com/doggybee/mcp-server-ccxt)

### Option B: Direct CCXT Tool Registration

Add CCXT tools directly to our tool system using `registerTool()`:

```typescript
// server/src/tools/cryptoTicker.ts
import { registerTool } from "../services/toolExecutor.js";
import ccxt from "ccxt";

const exchange = new ccxt.binance({ enableRateLimit: true });

registerTool({
  name: "crypto_ticker",
  description: "Get current BTC price and 24h stats from Binance",
  parameters: {
    type: "object",
    properties: {
      symbol: { type: "string", description: "Trading pair, e.g. BTC/USDT" },
    },
    required: ["symbol"],
  },
  execute: async ({ symbol }) => {
    const ticker = await exchange.fetchTicker(symbol);
    return {
      content: JSON.stringify({
        price: ticker.last,
        high24h: ticker.high,
        low24h: ticker.low,
        volume24h: ticker.baseVolume,
        change24h: ticker.percentage,
      }, null, 2),
    };
  },
});
```

This integrates directly with our native tool calling -- the LLM sees `crypto_ticker` alongside `exec_command`, `web_scrape`, etc. and can invoke it mid-conversation.

### Option C: Technical Indicators Tool

```typescript
// server/src/tools/technicalAnalysis.ts
registerTool({
  name: "technical_indicators",
  description: "Calculate RSI, MACD, EMA for a crypto pair using recent OHLCV data",
  parameters: {
    type: "object",
    properties: {
      symbol: { type: "string", description: "Trading pair, e.g. BTC/USDT" },
      timeframe: { type: "string", description: "Candle timeframe: 1h, 4h, 1d" },
      indicators: {
        type: "array",
        items: { type: "string", enum: ["rsi", "macd", "ema", "bollinger"] },
      },
    },
    required: ["symbol", "timeframe", "indicators"],
  },
  execute: async ({ symbol, timeframe, indicators }) => {
    const exchange = new ccxt.binance({ enableRateLimit: true });
    const ohlcv = await exchange.fetchOHLCV(symbol, timeframe, undefined, 100);
    // Calculate indicators from OHLCV data...
    // Return structured analysis
  },
});
```

---

## Leveraging Existing Infrastructure

### Smart Context Trimming for Long Trading Sessions

Our `contextManager.ts` already implements embedding-based relevance scoring via melmbox. For extended trading sessions:

- **Last 4 message groups** always kept (recency bias for recent market context)
- **Older messages** scored by cosine similarity to current query
- **Least relevant** dropped first, optionally summarized
- **Falls back** to basic trimming if melmbox unreachable

This means long BTC analysis sessions won't lose critical earlier context about positions or risk parameters.

### Web Scraping Pipeline for Market Data

Our Crawl4AI stack on melmbox handles news/sentiment gathering:

```
User: "Research BTC sentiment from latest news"
  --> LLM calls web_scrape on crypto news sites
  --> Crawl4AI (melmbox) fetches via proxy rotation
  --> Content returns as Markdown
  --> LLM synthesizes into sentiment summary
  --> Results auto-indexed in Meilisearch for future search_web_index calls
```

**Proxy rotation** (CA/US/NL exit IPs) prevents rate limiting from news sites.

### Memory System for Trading Knowledge

Our `save_memory` / `search_memory` tools backed by pgvector on melmbox provide persistent storage for:
- Learned trading patterns and strategies
- Past analysis results for comparison
- User's risk tolerance preferences
- Exchange-specific quirks and notes

---

## Models Worth Adding as Local Presets

These models could be added to `modelPresets.ts` for specialized trading tasks, leveraging ik_llama.cpp's router mode for hot-swapping.

### For Our Hardware: RTX 5070 Ti (16GB VRAM), 92GB RAM

| Model | GGUF Size (Q4) | Purpose | How to Run |
|-------|----------------|---------|------------|
| **Qwen3.5-9B** (current) | ~6GB | General analysis, tool calling | Already default preset |
| **FinGPT-MT-Llama-3-8B** | ~5GB Q4_K_M | Financial sentiment analysis | [GGUF available](https://huggingface.co/second-state/FinGPT-MT-Llama-3-8B-LoRA-GGUF) |
| **DeepSeek-R1-Distill-14B** | ~8-9GB | Deep chain-of-thought reasoning | [Unsloth GGUF](https://huggingface.co/unsloth/DeepSeek-R1-Distill-Qwen-14B-GGUF) |
| **QwQ-32B** (CPU offload) | ~20GB | Heavy reasoning tasks | GPU layers partial + 92GB RAM |

### Adding a FinGPT Preset

```typescript
// In modelPresets.ts
{
  id: "fingpt-8b-q4km",
  label: "FinGPT-MT 8B Q4_K_M",
  description: "Financial sentiment specialist",
  modelPath: `${HOME}/models/FinGPT-MT-Llama-3-8B-LoRA-Q4_K_M.gguf`,
  contextSize: 8192,
  flashAttention: true,
  jinja: true,
  noContextShift: true,
  cacheTypeK: "q4_0",
  cacheTypeV: "q4_0",
  parallelSlots: 1,
  threads: 2,
  gpuLayers: 999,
  nativeToolCalling: false, // FinGPT doesn't have tool-use chat template
}
```

With **router mode** (`LLAMA_ROUTER_MODE=1`), switching between Qwen3.5-9B (general) and FinGPT (sentiment) requires no restart -- just `POST /models/load`.

### CPU Offloading for Larger Models

With 92GB system RAM + AVX-512, partial GPU offloading is viable:

```typescript
{
  id: "qwq-32b-hybrid",
  label: "QwQ-32B Q4 (hybrid GPU+CPU)",
  description: "Deep reasoning — slower but powerful",
  modelPath: `${HOME}/models/QwQ-32B-Q4_K_M.gguf`,
  contextSize: 32768,
  flashAttention: true,
  jinja: true,
  reasoningFormat: "deepseek",
  noContextShift: true,
  cacheTypeK: "q4_0",
  cacheTypeV: "q4_0",
  parallelSlots: 1,
  threads: 8, // More threads for CPU layers
  gpuLayers: 28, // ~14GB on GPU, rest on CPU RAM
  nativeToolCalling: true,
}
```

Expected: ~15-25 t/s (vs 83 t/s for 9B fully on GPU). Useful for complex multi-step risk analysis where quality matters more than speed.

---

## Multi-Agent Trading Architecture

### TradingAgents Framework

[TradingAgents](https://github.com/TauricResearch/TradingAgents) (v0.2.0, Feb 2026) is a LangGraph-based multi-agent framework that mirrors real trading firms:

| Agent Role | Function |
|-----------|----------|
| Fundamentals Analyst | Financial metrics, intrinsic value evaluation |
| Sentiment Analyst | Social media mood, fear/greed via web scraping |
| News Analyst | Macro indicators, event impact assessment |
| Technical Analyst | MACD, RSI, pattern detection from OHLCV |
| Researcher Team | Bullish/bearish perspectives synthesis |
| Trader Agent | Final decision-making |
| Risk Manager | Position sizing, approval authority |

**Integration with our stack:**
- Supports Ollama as LLM provider (`llm_provider: "ollama"`)
- We could point it at ik_llama.cpp's OpenAI-compatible API directly
- Uses Alpha Vantage for market data (API key required)
- Could be extended with our `web_scrape` and `search_web_index` tools

Source: [GitHub TradingAgents](https://github.com/TauricResearch/TradingAgents), [DigitalOcean guide](https://www.digitalocean.com/resources/articles/tradingagents-llm-framework)

### Building It Ourselves

Our existing tool system already provides most of the primitives:

```
                         Bonobo Terminal
                              |
          +-------------------+-------------------+
          |                   |                   |
     web_scrape          exec_command        crypto_ticker
     web_search          search_code         technical_indicators
     web_crawl           read_file           (new tools)
          |                   |                   |
          v                   v                   v
    News/Sentiment       Backtesting         Market Data
    (Crawl4AI +          (Python scripts      (CCXT via
     Meilisearch)         via exec)           tool calling)
          |                   |                   |
          +-------------------+-------------------+
                              |
                              v
                     Qwen3.5-9B (local)
                     or Synthetic API (remote)
                     - Analyze all inputs
                     - Chain-of-thought reasoning
                     - Generate trade rationale
                              |
                              v
                     save_memory
                     - Store analysis for future reference
                     - Track strategy performance
```

The LLM orchestrates everything through multi-round tool calling -- no additional framework needed for basic analysis workflows.

---

## Financial Reasoning Benchmarks

### aimultiple.com Financial Reasoning (238 questions, multi-step quantitative)

| Model | Score | Available to Us? |
|-------|-------|-----------------|
| GPT-5 | 88.23% | No |
| Claude Opus 4.6 | 87.82% | No |
| Kimi K2.5 | 82.77% | Yes (Synthetic API: `synthetic-kimi-k2.5`) |
| gpt-oss-20b | 67.65% | Downloadable (20B, ~12GB Q4) |
| DeepSeek-V3 | 10.92% | Yes (Synthetic API: `synthetic-deepseek-v3.2`) |

Source: [aimultiple.com](https://aimultiple.com/finance-llm)

### Scale Labs PRBench-Finance (harder, professional-grade)

| Model | Score |
|-------|-------|
| Claude Opus 4.6 | 53.28 |
| GPT-5 | 51.32 |
| Kimi K2.5 | 46.51 |
| Llama 4 Maverick | 22.36 |

Source: [Scale Labs](https://labs.scale.com/leaderboard/prbench-finance)

**Takeaway:** Even the best models score ~53% on rigorous financial reasoning. Our Qwen3.5-9B is not benchmarked on these finance-specific suites, but its 81.7 GPQA Diamond score suggests strong analytical capability. For critical decisions, route to Synthetic API's Kimi-K2.5 or DeepSeek-V3.2.

---

## Specialized Finance Models (GGUF Available)

| Model | Base | GGUF Size (Q4) | Context | Purpose |
|-------|------|----------------|---------|---------|
| **FinGPT-MT-Llama-3-8B** | Llama 3 8B + LoRA | ~5GB | 8K | Multi-task financial NLP |
| **finance-LLM-13B** | AdaptLLM 13B | ~8GB | 4K | Financial text comprehension |
| **finance-LLM-7B** | AdaptLLM 7B | ~4GB | 4K | Lightweight financial text |
| **CryptoBERT** | BERT | ~0.5GB | 512 | Crypto-specific sentiment |

**FinGPT-MT-Llama-3-8B** is the most practical addition:
- GGUF files available in all quant levels (Q2 through F16)
- Q4_K_M (~5GB) fits easily alongside Qwen3.5-9B on our 16GB GPU
- Trained on financial news + tweets sentiment, outperforms GPT-4 on financial sentiment benchmarks
- Can run as a dedicated sentiment model via router mode hot-swap

Source: [FinGPT-MT GGUF](https://huggingface.co/second-state/FinGPT-MT-Llama-3-8B-LoRA-GGUF), [FinGPT GitHub](https://github.com/AI4Finance-Foundation/FinGPT)

---

## VRAM Planning

```
Our GPU: RTX 5070 Ti = 16GB VRAM
Our RAM: 92GB DDR5 (for CPU offloading)

Scenarios:
  Qwen3.5-9B Q8    = ~10GB   (default, 83 t/s, plenty of room)
  + FinGPT 8B Q4   = ~5GB    (router mode, hot-swap for sentiment)
  = 15GB total                (fits with KV cache headroom)

  DeepSeek-R1-14B Q4 = ~9GB  (swap in for deep reasoning tasks)
  QwQ-32B Q4 hybrid  = ~20GB (14GB GPU + 6GB CPU, ~20 t/s)

MoE models load ALL experts but activate a subset per token.
Total params = VRAM, active params = speed.
```

---

## Appropriate Use Cases

### What Our Stack Handles Well

1. **Sentiment analysis** -- `web_scrape` crypto news, LLM synthesizes, `save_memory` stores results
2. **Technical indicator reasoning** -- `crypto_ticker` + `technical_indicators` tools feed OHLCV to LLM
3. **Risk management** -- thinking tokens provide auditable chain-of-thought for position sizing
4. **Strategy backtesting code** -- LLM writes Python scripts, `exec_command` runs them
5. **Research synthesis** -- `web_crawl` multiple sources, smart context trimming keeps relevant data
6. **Multi-round analysis** -- native tool calling loops handle fetch-analyze-decide workflows

### What Requires Remote Models (Synthetic API)

- Complex multi-step financial reasoning (use `synthetic-kimi-k2.5` or `synthetic-deepseek-v3.2`)
- Evaluating novel strategies with limited precedent
- Long-context analysis spanning months of data (256K context on remote presets)

### Do NOT Use LLMs For

- **Price prediction** -- LLMs "performed poorly on highly volatile assets like BTC and ETH" ([MDPI 2025](https://www.mdpi.com/2674-1032/4/4/53))
- **High-frequency trading** -- even at 83 t/s, inference latency is orders of magnitude too slow
- **Autonomous trading without oversight** -- probabilistic outputs require human validation
- **Replacing domain expertise** -- LLMs lack real market experience and psychology understanding

---

## Implementation Roadmap

### Phase 1: Crypto Data Tools (Minimal Effort)
- [ ] Add `crypto_ticker` tool via CCXT (`registerTool()` in `server/src/tools/`)
- [ ] Add `technical_indicators` tool for RSI/MACD/EMA calculations
- [ ] Test native tool calling integration with Qwen3.5-9B

### Phase 2: FinGPT Sentiment Preset
- [ ] Download [FinGPT-MT-Llama-3-8B Q4_K_M](https://huggingface.co/second-state/FinGPT-MT-Llama-3-8B-LoRA-GGUF) GGUF
- [ ] Add preset to `modelPresets.ts`
- [ ] Test router mode hot-swap between Qwen3.5-9B and FinGPT

### Phase 3: Persistent Trading Knowledge
- [ ] Create trading-specific memory schemas in `save_memory`
- [ ] Auto-index market research into Meilisearch via `search_web_index`
- [ ] Build a "trading context" that loads recent analysis via smart context trimming

### Phase 4: Multi-Agent (Optional)
- [ ] Evaluate TradingAgents framework pointed at our ik_llama.cpp API
- [ ] Or build lightweight agent routing in `chat.ts` (analyst mode vs trader mode)

---

## Disclaimers

1. Past performance does not guarantee future results
2. LLMs are probabilistic -- same input may yield different outputs
3. Always paper trade before committing real capital
4. Crypto markets are highly volatile -- risk management is essential
5. Ensure compliance with local regulations for automated trading
6. Benchmark scores vary significantly between evaluation suites -- do not over-index on any single number

---

## Sources

- [Qwen3.5-9B Model Card -- HuggingFace](https://huggingface.co/Qwen/Qwen3.5-9B)
- [Qwen3.5-9B GGUF -- Unsloth](https://huggingface.co/unsloth/Qwen3.5-9B-GGUF)
- [Qwen3.5 Assessment in LMStudio -- Not Quite Random](https://notquiterandom.com/2026/03/04/assessment-of-qwen3-5-9b-in-lmstudio/)
- [Qwen3.5 beats GPT-OSS-120B -- VentureBeat](https://venturebeat.com/technology/alibabas-small-open-source-qwen3-5-9b-beats-openais-gpt-oss-120b-and-can-run)
- [Qwen Function Calling Docs](https://qwen.readthedocs.io/en/latest/framework/function_call.html)
- [ik_llama.cpp Server README -- GitHub](https://github.com/ikawrakow/ik_llama.cpp/blob/main/examples/server/README.md)
- [llama.cpp Function Calling Docs](https://github.com/ggml-org/llama.cpp/blob/master/docs/function-calling.md)
- [CCXT MCP Server -- GitHub](https://github.com/doggybee/mcp-server-ccxt)
- [CCXT MCP Deep Dive -- Skywork](https://skywork.ai/skypage/en/unlocking-crypto-data-ai-ccxt-mcp-server/1978305847659794432)
- [FinGPT-MT-Llama-3-8B GGUF -- HuggingFace](https://huggingface.co/second-state/FinGPT-MT-Llama-3-8B-LoRA-GGUF)
- [FinGPT -- GitHub](https://github.com/AI4Finance-Foundation/FinGPT)
- [TradingAgents Framework -- GitHub](https://github.com/TauricResearch/TradingAgents)
- [TradingAgents Guide -- DigitalOcean](https://www.digitalocean.com/resources/articles/tradingagents-llm-framework)
- [Multi-Agent Crypto Bot with Local LLMs -- DEV.to](https://dev.to/harishkotra/building-a-multi-agent-crypto-trading-bot-with-local-llms-recall-and-agno-46mg)
- [aimultiple Finance LLM Benchmark](https://aimultiple.com/finance-llm)
- [Scale Labs PRBench-Finance](https://labs.scale.com/leaderboard/prbench-finance)
- [LLM Crypto Sentiment Analysis -- MDPI](https://www.mdpi.com/2504-2289/8/6/63)
- [LLM Crypto Nowcasting -- MDPI](https://www.mdpi.com/2674-1032/4/4/53)
- [AI API Pricing Comparison 2026 -- NovAI](https://aiapi-pro.com/blog/ai-api-pricing-comparison)

---

*Document Version: 3.0*
*Last Updated: March 2026*
