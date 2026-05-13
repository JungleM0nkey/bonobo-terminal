/**
 * Phase C1 + C2 unit tests:
 *  - buildToolManifest counts statuses and trims the recent list.
 *  - formatManifestBlock builds the expected `## Completed so far` block.
 *  - buildSynthesisNudge stitches manifest + base nudge in the right order.
 */
import { describe, it, expect } from "bun:test";
import {
  buildSynthesisNudge,
  buildToolManifest,
  formatManifestBlock,
} from "../../../../services/chat/loop/runFinalizationRound.js";
import { EMPTY_SYNTHESIS_BANNER } from "../../../../services/chat/shared/orchestratorMessages.js";
import type { ChatMessage } from "../../../../types/index.js";

function assistantToolCall(id: string, name: string, args: Record<string, unknown>): ChatMessage {
  return {
    role: "assistant",
    content: "",
    tool_calls: [{ id, name, arguments: args }],
  } as unknown as ChatMessage;
}
function toolResult(id: string, content: string): ChatMessage {
  return { role: "tool", content, tool_call_id: id } as unknown as ChatMessage;
}

describe("buildToolManifest", () => {
  it("counts succeeded / denied / errored results", () => {
    const messages: ChatMessage[] = [
      assistantToolCall("1", "exec_command", { command: "ls" }),
      toolResult("1", "drwx ...\n"),
      assistantToolCall("2", "write_file", { path: "src/foo.ts" }),
      toolResult("2", "The user declined this write_file call. ..."),
      assistantToolCall("3", "search_code", { query: "needle" }),
      toolResult("3", "Error executing search_code: needle not found"),
    ];
    const m = buildToolManifest(messages);
    expect(m.successCount).toBe(1);
    expect(m.deniedCount).toBe(1);
    expect(m.errorCount).toBe(1);
    expect(m.recent.map((r) => r.name)).toEqual(["exec_command", "write_file", "search_code"]);
  });

  it("caps recent calls to 5 (newest last)", () => {
    const messages: ChatMessage[] = [];
    for (let i = 0; i < 8; i++) {
      messages.push(assistantToolCall(String(i), `tool_${i}`, { command: `cmd_${i}` }));
      messages.push(toolResult(String(i), "ok"));
    }
    const m = buildToolManifest(messages);
    expect(m.recent.length).toBe(5);
    expect(m.recent[0].name).toBe("tool_3");
    expect(m.recent[4].name).toBe("tool_7");
  });
});

describe("formatManifestBlock", () => {
  it("renders the Completed-so-far block with totals and bullets", () => {
    const block = formatManifestBlock({
      recent: [{ name: "exec_command", summary: "command=ls" }],
      successCount: 2,
      deniedCount: 0,
      errorCount: 1,
    });
    expect(block).toContain("## Completed so far");
    expect(block).toContain("2 succeeded");
    expect(block).toContain("1 errored");
    expect(block).toContain("- exec_command (command=ls)");
  });

  it("returns empty string when there's nothing to report", () => {
    expect(formatManifestBlock({ recent: [], successCount: 0, deniedCount: 0, errorCount: 0 })).toBe("");
  });
});

describe("buildSynthesisNudge", () => {
  it("prepends the manifest block before the base nudge", () => {
    const out = buildSynthesisNudge(false, {
      recent: [{ name: "x", summary: "" }],
      successCount: 1,
      deniedCount: 0,
      errorCount: 0,
    });
    expect(out.indexOf("## Completed so far")).toBeLessThan(out.indexOf("[System]"));
    expect(out).toContain("what's still pending");
  });

  it("skips the manifest block when manifest is undefined", () => {
    const out = buildSynthesisNudge(false);
    expect(out).not.toContain("## Completed so far");
    expect(out).toContain("[System]");
  });
});

describe("EMPTY_SYNTHESIS_BANNER", () => {
  it("mentions Continue this task so the UI can wire it up", () => {
    expect(EMPTY_SYNTHESIS_BANNER).toContain("Continue this task");
  });
});
