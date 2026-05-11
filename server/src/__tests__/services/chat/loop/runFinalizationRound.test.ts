/**
 * Unit tests for the pure helpers exported by runFinalizationRound.
 *
 * The full round path (transport + stream consumption) requires a mocked LLM
 * stream and is exercised end-to-end in chatOrchestrator integration tests;
 * these tests cover the deterministic pieces that don't need that scaffolding.
 */
import { describe, test, expect } from "bun:test";
import {
  buildSynthesisNudge,
  stripXmlToolsBlock,
} from "../../../../services/chat/loop/runFinalizationRound.js";
import {
  MAX_ROUNDS_SYNTHESIS_NUDGE,
  MAX_ROUNDS_SYNTHESIS_PLAN_ADDENDUM,
} from "../../../../services/chat/shared/orchestratorMessages.js";

describe("buildSynthesisNudge", () => {
  test("returns plain nudge in non-plan mode", () => {
    expect(buildSynthesisNudge(false)).toBe(MAX_ROUNDS_SYNTHESIS_NUDGE);
  });

  test("appends plan-mode addendum when planMode is true", () => {
    const nudge = buildSynthesisNudge(true);
    expect(nudge.startsWith(MAX_ROUNDS_SYNTHESIS_NUDGE)).toBe(true);
    expect(nudge.endsWith(MAX_ROUNDS_SYNTHESIS_PLAN_ADDENDUM)).toBe(true);
  });
});

describe("stripXmlToolsBlock", () => {
  test("removes the `# Tools\\n\\n<tools>...</IMPORTANT>` block emitted by buildSystemPrompt", () => {
    const prompt = [
      "You are an agent.",
      "",
      "# Tools",
      "",
      "You have access to the following functions:",
      "",
      "<tools>",
      '{"type":"function","function":{"name":"read_file"}}',
      "</tools>",
      "",
      "If you choose to call a function ONLY reply in the following format with NO suffix:",
      "",
      "<tool_call>",
      "<function=example>",
      "</function>",
      "</tool_call>",
      "",
      "<IMPORTANT>",
      "Reminder:",
      "- Use the right format.",
      "</IMPORTANT>",
      "",
      "## Current Session",
      "",
      "Working directory: /home/x",
    ].join("\n");

    const stripped = stripXmlToolsBlock(prompt);
    expect(stripped).not.toContain("<tools>");
    expect(stripped).not.toContain("</tools>");
    expect(stripped).not.toContain("<tool_call>");
    expect(stripped).not.toContain("</IMPORTANT>");
    expect(stripped).toContain("You are an agent.");
    expect(stripped).toContain("## Current Session");
    expect(stripped).toContain("Working directory: /home/x");
  });

  test("returns input unchanged when no tools block present (native mode prompt)", () => {
    const prompt = "You are an agent.\n\n## Tool Guidelines\n\n- read_terminal before commands.";
    expect(stripXmlToolsBlock(prompt)).toBe(prompt);
  });
});
