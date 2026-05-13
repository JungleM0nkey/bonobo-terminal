/**
 * Locks Phase A1+A3 prompt strings from
 * docs/roadmaps/2026-05-11-orchestrator-multi-step-finish-rate.md.
 *
 * If the strings drift, the system stops nudging the model toward batched
 * heredocs / treating denials as retriable feedback, and we silently
 * regress the multi-step finish rate.
 */
import { describe, it, expect } from "bun:test";
import { buildSystemPrompt } from "../../../../services/systemPrompt.js";

const PROMPT = buildSystemPrompt({
  cwd: "/tmp",
  tools: [],
  nativeToolCalling: true,
});

describe("scaffold-friendly system prompt", () => {
  it("nudges exec_script for 3+ file writes (Phase A1)", () => {
    expect(PROMPT).toContain("for writing 3+ files");
    expect(PROMPT).toContain("chain heredocs");
    expect(PROMPT).toContain("Single approval per scaffold, not per file");
  });

  it("frames denied tool calls as retriable feedback (Phase A3)", () => {
    expect(PROMPT).toContain("denied, treat it as feedback");
    expect(PROMPT).toContain("Denied calls are retriable");
  });
});
