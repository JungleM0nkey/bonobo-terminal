# Local LLM Guide for BTC Day Trading

*Research compiled: 2025*

---

## Executive Summary

This guide summarizes the best locally-runnable Large Language Models (LLMs) for BTC day trading analysis, categorized by hardware constraints and use cases.

**Key Finding:** No LLM can reliably predict BTC prices. Models should be used for sentiment analysis, technical indicator calculation, risk management logic, and backtesting — not live price prediction.

---

## Top Recommendations by Hardware

### 1. High-End Setup (24-48GB VRAM)

| Model | Quantization | Best For |
|-------|--------------|----------|
| **Kimi K2.5** | Q4/Q8 | Pattern recognition, complex reasoning |
| **Qwen3-Coder-30B-A3B** | Q4/Q8 | Technical analysis, code generation |

**Why Kimi K2.5?**
- Scored **82.77%** on financial reasoning benchmarks
- One of the highest scores among locally-runnable models
- Excellent at time-series reasoning and pattern recognition

**Why Qwen3-Coder-30B-A3B?**
- Optimized for technical analysis
- Fast inference for real-time decisions
- Strong coding abilities for strategy implementation

---

### 2. Mid-Range (8-16GB VRAM)

| Model | Quantization | Best For |
|-------|--------------|----------|
| **LFM2-8B-A1B** | Q8 | Real-time analysis, quick inference |

**Why LFM2-8B-A1B?**
- "Surprisingly strong for general knowledge, very quick"
- Excellent balance of reasoning and speed for intraday decisions
- Handles technical indicators and chart pattern recognition well

---

### 3. Budget/Laptop (4-8GB VRAM)

| Model | Quantization | Best For |
|-------|--------------|----------|
| **Qwen3-4B** | Q8 | Tool integration, API automation |
| **LFM2-2.6B-Exp** | Q8 | Low-latency decision making |

**Why Qwen3-4B?**
- "Really good at tool-calling" — ideal for trading API integration
- Fast enough for time-sensitive decisions
- Efficient resource usage

---

## Model Specifications Comparison

| Model | Parameters | Min VRAM (Q4) | Min VRAM (Q8) | Context Window | Financial Reasoning |
|-------|------------|---------------|---------------|----------------|---------------------|
| Kimi K2.5 | 32B | ~18GB | ~32GB | 128K | 82.77% |
| Qwen3-Coder-30B-A3B | 30B | ~17GB | ~30GB | 128K | High |
| LFM2-8B-A1B | 8B | ~5GB | ~9GB | 128K | Good |
| Qwen3-4B | 4B | ~2.5GB | ~4.5GB | 128K | Moderate |
| LFM2-2.6B-Exp | 2.6B | ~1.5GB | ~3GB | 128K | Moderate |

---

## Key Considerations for Trading Use

### Critical Requirements

| Factor | Recommendation | Why It Matters |
|--------|----------------|----------------|
| **Reasoning** | Choose RLVR-trained models (DeepSeek R1 architecture or similar) | Better logical deduction for risk assessment |
| **Speed** | Use Q4 quantization | Faster inference critical for day trading |
| **Context** | Minimum 8K context | Hold multiple timeframes of OHLCV data |
| **Tool Use** | Function-calling capable models | Essential for API integration |

### VRAM Calculation Formula

```
VRAM needed ≈ (Parameters × Quantization bits) / 8 / 1024³

Example: 8B model at Q4 (4-bit)
= (8,000,000,000 × 4) / 8 / 1,073,741,824
≈ 3.7 GB (plus overhead)
```

---

## Recommended Use Cases

### ✅ Appropriate Uses

1. **Sentiment Analysis**
   - Analyzing news and social media for market sentiment
   - Processing multiple sources simultaneously
   - Identifying fear/greed indicators

2. **Technical Indicator Calculation**
   - RSI, MACD, EMA calculations
   - Pattern recognition (support/resistance levels)
   - Volume analysis

3. **Risk Management Logic**
   - Position sizing calculations
   - Stop-loss rule generation
   - Portfolio risk assessment

4. **Strategy Backtesting**
   - Validating trading strategies on historical data
   - Identifying strategy weaknesses
   - Optimizing parameters

### ❌ Inappropriate Uses

- **Live Price Prediction**: Research shows even GPT-5 and Claude Opus achieve only ~88% accuracy on financial reasoning tasks, NOT price prediction
- **Emotional Trading Decisions**: LLMs don't understand market psychology
- **High-Frequency Trading**: Latency too high compared to specialized systems

---

## Implementation Recommendations

### Recommended Frameworks

| Framework | Use Case | Integration |
|-----------|----------|-------------|
| **Backtrader** | Strategy backtesting | Python-based, easy LLM integration |
| **CCXT** | Exchange connectivity | Universal exchange API |
| **LangChain** | LLM orchestration | Tool calling and agent frameworks |
| **Ollama** | Local model serving | Simple deployment |

### Sample Architecture

```
┌─────────────────┐     ┌──────────────────┐     ┌─────────────────┐
│   Exchange API  │────▶│   Data Pipeline  │────▶│   Local LLM     │
│  (Binance, etc) │     │  (OHLCV + News)  │     │  (Analysis)     │
└─────────────────┘     └──────────────────┘     └─────────────────┘
                                                           │
                                                           ▼
                                                  ┌─────────────────┐
                                                  │  Risk Engine    │
                                                  │ (Position Sizing)│
                                                  └─────────────────┘
                                                           │
                                                           ▼
                                                  ┌─────────────────┐
                                                  │  Execution      │
                                                  │  (Paper/Live)   │
                                                  └─────────────────┘
```

---

## Benchmark Sources

- Financial Reasoning: Standardized financial QA benchmarks
- Speed Tests: Tokens/second on consumer GPUs (RTX 4090, 3090)
- Memory Usage: Actual measured VRAM consumption with Ollama/lmstudio

---

## Important Disclaimers

1. **Past performance does not guarantee future results**
2. **LLMs are probabilistic, not deterministic** — same input may yield different outputs
3. **Always paper trade first** before committing real capital
4. **Crypto markets are highly volatile** — risk management is essential
5. **Regulatory compliance** — ensure automated trading complies with local regulations

---

## Next Steps

1. Determine your hardware constraints (VRAM available)
2. Select appropriate model from recommendations above
3. Set up local inference server (Ollama, llama.cpp, or vLLM)
4. Integrate with paper trading exchange (Binance Testnet, etc.)
5. Backtest strategies before live deployment

---

*Document Version: 1.0*
*Last Updated: 2025*
