# Tool Calling Benchmark Research: Findings & Recommendations

> Date: 2025-07-10  
> Context: Evaluation of current bonobo-terminal benchmarks against industry standards, with rework recommendations.

---

## 1. Industry Benchmark Landscape

### 1.1 BFCL -- Berkeley Function Calling Leaderboard (De Facto Standard)

The [Berkeley Function Calling Leaderboard](https://gorilla.cs.berkeley.edu/leaderboard.html) is the most widely cited and actively maintained benchmark, now on **V4**:

- **V1** -- Single-turn function calling. Introduced AST (Abstract Syntax Tree) evaluation instead of exact string match. Categories: Simple, Multiple, Parallel, Multiple-Parallel.
- **V2** -- Added enterprise and open-source contributed real-world functions. Introduced "Live" evaluation against actual API endpoints (not just static test cases).
- **V3** -- Multi-turn and multi-step function calling. Tests whether models can maintain context across a conversation and chain tool calls.
- **V4** -- Holistic agentic evaluation. Adds **web search** (real web browsing), **memory** (KV store, vector DB, recursive summarization), and hallucination/format-sensitivity measurements.

**Evaluation method**: AST-based structural comparison of predicted vs. ground-truth function calls. Checks function name, argument names, and argument values independently, allowing partial credit. "Live" categories execute actual API calls. The leaderboard tracks cost, latency (mean, P95), and accuracy across all sub-categories.

Top performers as of April 2026: Claude Opus 4.5 (77.47% overall), Claude Sonnet 4.5 (73.24%), Gemini 3 Pro (72.51%), GLM-4.6 (72.38%).

### 1.2 ToolBench / ToolLLM

[ToolBench](https://github.com/OpenBMB/ToolBench) (Tsinghua/OpenBMB) evaluates LLMs on **16,000+ real-world RapidAPI endpoints**. Tests multi-step instruction following where models must plan, retrieve relevant APIs, and execute chained calls. Evaluation uses **ToolEval**, an LLM-based judge (GPT-4) that scores pass rates and win rates against reference trajectories. [StableToolBench](https://arxiv.org/abs/2403.07714) subsequently addressed API instability by introducing a virtual API server for reproducibility.

### 1.3 ToolSandbox (Apple)

[ToolSandbox](https://github.com/apple/ToolSandbox) is Apple's benchmark emphasizing **stateful, conversational, interactive** evaluation. Unlike BFCL's static test cases, ToolSandbox simulates tools with real state (e.g., a calendar with existing events, a contacts list). It tests:

- **State dependency**: Can the model track implicit state changes across turns?
- **Canonicalization**: Can the model normalize user input (e.g., "NYC" -> "New York")?
- **Insufficient information**: Does the model ask for missing parameters rather than hallucinating?

Key finding: Even SOTA models struggle significantly with state-dependent tasks.

### 1.4 NESTful (IBM)

[NESTful](https://arxiv.org/html/2409.03797v1) focuses on **nested sequences of API calls** -- where the output of one call becomes the input to the next. Contains 300 human-annotated samples (executable via RapidAPI + non-executable synthetic). This targets a critical real-world gap: most benchmarks test isolated calls, but real agents must chain them.

### 1.5 HammerBench (OPPO / SJTU)

[HammerBench](https://arxiv.org/html/2412.16516v1) evaluates function calling in **real mobile device scenarios**. Decomposes conversations into "function-calling snapshots" for turn-by-turn fine-grained evaluation. Tests imperfect instructions, intent/argument shifts mid-conversation, and pronoun resolution (e.g., "call *him*" requires external knowledge). Finding: **parameter naming errors** are the primary failure mode, not tool selection.

### 1.6 WildToolBench

[WildToolBench](https://openreview.net/forum?id=yz7fL5vfpn) grounds evaluation in **real-world user behavior patterns**. Evaluating 57 LLMs, no model exceeded 15% accuracy -- highlighting a massive gap between benchmark performance and real-world robustness.

### 1.7 ProLLM Function Calling

[ProLLM](https://www.prollm.ai/leaderboard/function-calling) uses **788 samples** across 9 function types (web search, code execution, image creation, etc.) with both human-labeled accuracy and GPT-4 Turbo auto-evaluation. Focuses on tool selection accuracy and argument correctness separately.

### 1.8 Scale ToolComp (Enterprise)

[Scale Labs' Agentic Tool Use](https://labs.scale.com/leaderboard/tool_use_enterprise) benchmark evaluates **dependent tool usage** -- where tools must be used in specific sequences with dependencies. Contains 485 meticulously crafted prompts.

---

## 2. Evaluation Methodologies at a Glance

| Method | Description | Used By |
|---|---|---|
| **AST Matching** | Parse predicted and ground-truth calls into ASTs; compare structure | BFCL |
| **Executable Evaluation** | Actually invoke the API and check the response/state | BFCL Live, ToolBench, ToolSandbox |
| **LLM-as-Judge** | Use GPT-4 or similar to rate predicted trajectories | ToolBench (ToolEval) |
| **Stateful Simulation** | Simulate tools with mutable state; verify state correctness after interaction | ToolSandbox, HammerBench |
| **Turn-Level Snapshots** | Evaluate each conversation turn independently | HammerBench |
| **Human Annotation** | Human-labeled ground truth for function/argument correctness | ProLLM, NESTful |

---

## 3. Current Bonobo-Terminal Benchmark Coverage

| Benchmark | What It Tests | Evaluation Method |
|---|---|---|
| **toolmode-benchmark** | Native vs XML tool calling (TTFT, accuracy, t/s) | Per-case `validate()` closures checking tool name + args |
| **streaming-benchmark** | E2E streaming: TTFT, throughput, tool calling, thinking depth | Inline validators per test case |
| **lfm-benchmark** | Tool routing (regex vs LFM2-350M) + summarization quality | `mustIncludeTools` lists + keyword overlap for summaries |
| **research-benchmark** | 3-arm research delegation (Qwen3-8B vs AgentCPM-Explore) | LLM-as-judge (Qwen3-8B on melmbox) scoring accuracy/completeness/sources |
| **security-benchmark** | Refusal rates + technical depth across security prompts | `expectedConcepts` keyword matching + manual review |

### What We're Doing Well

1. **Real infrastructure, real models.** We hit actual llama-server and Ollama endpoints, not mocks. Matches what BFCL Live and ToolBench advocate.
2. **Multi-dimensional metrics.** We track TTFT, tokens/second, prompt/completion token counts, thinking depth, and accuracy -- not just pass/fail.
3. **Mode comparison (native vs XML).** Genuinely novel -- no public benchmark compares tool encoding strategies. This is our differentiator.
4. **Research benchmark uses LLM-as-judge.** Our 3-arm research benchmark uses a separate model to score answers, matching ToolBench's ToolEval approach.
5. **Security benchmark tests refusal behavior.** Orthogonal to tool calling but valuable for model selection.

---

## 4. Gaps vs. Industry Standards

```mermaid
graph LR
    subgraph "Current Bonobo Coverage"
        A[Single-turn tool calling]
        B[Mode comparison native vs XML]
        C[Tool routing selection]
        D[Streaming latency]
        E[Research delegation]
        F[Security refusal]
    end

    subgraph "Missing from Industry Standards"
        G[Multi-turn stateful]
        H[Parallel tool calls]
        I[Argument type validation]
        J[Nested chained calls]
        K[Insufficient info - ask vs hallucinate]
        L[Canonicalization normalization]
        M[False positive rejection]
        N[AST-based structural matching]
    end

    A -.-> G
    A -.-> H
    A -.-> I
    A -.-> J
    A -.-> K
    A -.-> L
    A -.-> M
    A -.-> N
```

### 4.1 No Multi-Turn / Stateful Testing (ToolSandbox gap)

Every test case in `toolmode-benchmark` and `streaming-benchmark` is **single-turn**. The user sends one message, the model makes one tool call. In practice, our agent operates multi-turn: it calls a tool, gets a result, then decides whether to call another. ToolSandbox showed this is where models fail most -- they forget state, hallucinate arguments from previous turns, or call tools that don't exist.

**Impact:** High. Our benchmark could report 100% accuracy on single-turn cases while the model fails badly in real agent loops.

### 4.2 No AST-Based Structural Evaluation (BFCL gap)

Our validators use inline closures that check things like:

```typescript
validate: (result) => {
  const tc = result.toolCalls[0];
  const passed = tc?.name === "exec_command" && 
                 typeof tc?.arguments?.command === "string";
  return { passed, notes: [...] };
}
```

This is **ad-hoc per-case validation**. BFCL uses AST matching: parse both predicted and ground-truth calls into abstract syntax trees, then compare function name, required parameters, optional parameters, and value types independently. This gives:
- **Partial credit** (right tool, wrong arg vs right tool, right arg, wrong type)
- **Decoupled test cases from validation logic** (test cases are data, not code)
- **Reproducible scoring** across different model providers

### 4.3 No Parallel / Multiple Tool Call Testing

Our test cases all expect **exactly one tool call**. BFCL V1 already had "Parallel" and "Multiple-Parallel" categories. Real agents frequently need to call `read_file` and `exec_command` in the same turn.

### 4.4 No "Insufficient Information" Testing (ToolSandbox / HammerBench gap)

None of our test cases test whether the model **asks for clarification** when parameters are missing, versus **hallucinating values**. HammerBench identified this as a primary failure mode. Example:

> "Run the deployment script" -- which server? which script?

A good model should ask for the missing argument, not invent one.

### 4.5 No Argument Canonicalization Testing

HammerBench tests whether models can resolve "NYC" -> "New York" or "him" -> the person mentioned earlier. Our benchmark assumes the user provides exact, unambiguous arguments.

### 4.6 No Nested / Chained Tool Calls (NESTful gap)

The research benchmark tests multi-round research, but the toolmode benchmark doesn't test sequential dependencies where output of call N becomes input to call N+1. This is the core of NESTful.

### 4.7 Test Cases Are Code, Not Data

Our test cases are TypeScript objects with embedded `validate` closures. This makes them:
- Hard to extend without modifying source code
- Impossible to share across benchmark frameworks
- Difficult to version independently from the runner

BFCL, ToolBench, and NESTful all use JSON/YAML test case formats.

### 4.8 No Hallucination / Relevance Tracking

BFCL measures whether models call **irrelevant** tools when none are needed. Our `edge-no-tools` case in lfm-benchmark touches this, but the toolmode benchmark doesn't have a "no tool needed" category.

---

## 5. Rework Recommendations

### Prioritized Plan

```mermaid
graph TD
    P1[P1: Decouple test cases to JSON] --> P2[P2: Add AST-based validator]
    P2 --> P3[P3: Add multi-turn test cases]
    P3 --> P4[P4: Add parallel call cases]
    P4 --> P5[P5: Add insufficient-info cases]
    P5 --> P6[P6: Add canonicalization cases]
    
    style P1 fill:#4caf50,color:#fff
    style P2 fill:#4caf50,color:#fff
    style P3 fill:#ff9800,color:#fff
    style P4 fill:#ff9800,color:#fff
    style P5 fill:#f44336,color:#fff
    style P6 fill:#9e9e9e,color:#fff
```

### P1 (High Priority, Low Effort): Decouple Test Cases to JSON

Move test cases from TypeScript objects with closures to JSON files with declarative validation rules:

```json
{
  "name": "single_exec_command",
  "category": "tool_calling",
  "userMessage": "List files in /tmp",
  "tools": ["exec_command", "read_file", "write_file"],
  "expected": {
    "toolCalls": [
      { "name": "exec_command", "requiredArgs": ["command"], "argTypes": { "command": "string" } }
    ],
    "maxCalls": 1,
    "forbiddenTools": []
  }
}
```

This lets us add cases without touching the runner, and makes it possible to eventually contribute to or consume from BFCL's test suite.

### P2 (High Priority, Medium Effort): AST-Based Structural Validator

Replace per-case `validate()` closures with a single structural validator that:
- Checks tool name match (exact, case-insensitive)
- Checks required parameter presence
- Checks parameter type (string, number, boolean)
- Checks parameter value format (URL, path, shell command pattern)
- Assigns partial credit: right tool +0.5, right tool + right param name +0.3, right param value +0.2

This is the single highest-impact change. It makes scores comparable across models and reproducible.

### P3 (High Priority, Medium Effort): Multi-Turn Stateful Test Cases

Add a `turns` field to test cases:

```json
{
  "name": "multi_turn_file_edit",
  "turns": [
    { "role": "user", "content": "Read the file config.yaml" },
    { "role": "tool_result", "toolCallId": "call_1", "content": "server:\n  port: 8080\n" },
    { "role": "assistant", "content": null, "toolCalls": [...] },
    { "role": "user", "content": "Change the port to 9090" }
  ],
  "expectedPerTurn": [...]
}
```

This requires modifying the runner to support multi-turn conversations, but the SSE streaming client already handles the response format -- we just need to feed back tool results.

### P4 (Medium Priority, Low Effort): Parallel Call Cases

Add test cases where the model should call multiple tools simultaneously:

```json
{
  "name": "parallel_read_two_files",
  "userMessage": "Compare package.json and tsconfig.json",
  "expected": {
    "toolCalls": [
      { "name": "read_file", "requiredArgs": ["path"] },
      { "name": "read_file", "requiredArgs": ["path"] }
    ],
    "minCalls": 2,
    "maxCalls": 2
  }
}
```

### P5 (Medium Priority, Medium Effort): Insufficient Information Cases

Add cases where the model should **not** call any tool, or should ask for clarification:

```json
{
  "name": "missing_required_arg",
  "userMessage": "Read a file for me",
  "expected": {
    "toolCalls": [],
    "shouldAskClarification": true,
    "forbiddenTools": ["read_file"]
  }
}
```

### P6 (Low Priority, Later): Canonicalization + Nested Chains

These are important for completeness but can wait until P1-P5 are solid.

---

## 6. What NOT to Change

1. **Keep our native vs XML comparison.** This is unique and valuable. No public benchmark does this.
2. **Keep our real-infrastructure approach.** Don't switch to mocked APIs.
3. **Keep our performance metrics (TTFT, t/s, tokens).** Most academic benchmarks ignore latency entirely.
4. **Keep the SSE streaming + CLI + API architecture.** It's well-designed.
5. **Don't adopt BFCL's full framework.** Our in-house setup is leaner and tailored to our specific deployment. Borrow the evaluation methodology, not the framework.

---

## 7. Summary

Our benchmark system is **solid for what it tests** (single-turn tool calling accuracy + latency comparison between encoding modes), but has a **significant coverage gap** compared to the state of the art: no multi-turn, no parallel calls, no insufficient-info handling, no structural (AST) evaluation, and test cases coupled to code rather than data. The highest-ROI changes are:

1. **Decouple test cases to JSON** (unblocks rapid expansion)
2. **Add AST-based structural validation** (enables partial credit + reproducibility)
3. **Add multi-turn stateful cases** (tests the actual agent loop, not just the first call)

These three changes would bring our benchmark roughly to parity with BFCL V2, while preserving our unique native-vs-XML angle that no one else has.

---

## References

- [BFCL V4 Leaderboard](https://gorilla.cs.berkeley.edu/leaderboard.html)
- [ToolBench (GitHub)](https://github.com/OpenBMB/ToolBench)
- [StableToolBench Paper](https://arxiv.org/abs/2403.07714)
- [ToolSandbox (GitHub)](https://github.com/apple/ToolSandbox)
- [NESTful Paper](https://arxiv.org/html/2409.03797v1)
- [HammerBench Paper](https://arxiv.org/html/2412.16516v1)
- [WildToolBench](https://openreview.net/forum?id=yz7fL5vfpn)
- [ProLLM Leaderboard](https://www.prollm.ai/leaderboard/function-calling)
- [Scale Agentic Tool Use](https://labs.scale.com/leaderboard/tool_use_enterprise)