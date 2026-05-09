/**
 * Round-trip tests for the WS approval channel union.
 */

import { describe, expect, test } from "bun:test";
import {
  ApprovalServerMessageSchema,
  ApprovalClientMessageSchema,
  type ApprovalServerMessage,
  type ApprovalClientMessage,
} from "../wsApproval.js";

const serverFixtures: ApprovalServerMessage[] = [
  {
    type: "tool:request",
    toolCall: {
      id: "tc_1",
      name: "exec_command",
      arguments: { cmd: "ls" },
      riskTier: "execute",
    },
  },
  {
    type: "tool:request",
    toolCall: {
      id: "tc_2",
      name: "exec_tool_chain",
      arguments: { body: "..." },
      riskTier: "execute",
      displayName: "Run tool chain",
    },
    approvalIndex: 1,
    approvalTotal: 3,
    plan: [{ tool: "read_file", args: { path: "x" } }],
    dynamicWarning: "loops detected",
    chainContext: { chainId: "ch_1", kind: "inner" },
    allowApproveAllRemaining: true,
  },
  {
    type: "tool:result",
    toolCallId: "tc_1",
    content: "ok",
    status: "success",
  },
  {
    type: "sudo:request",
    requestId: "req_1",
    command: "sudo apt update",
  },
];

const clientFixtures: ApprovalClientMessage[] = [
  { type: "auth", token: "deadbeef" },
  { type: "tool:approve", toolCallId: "tc_1" },
  { type: "tool:approve-all-remaining", toolCallId: "tc_2" },
  { type: "tool:deny", toolCallId: "tc_3" },
  { type: "sudo:response", requestId: "req_1", password: "hunter2" },
  { type: "sudo:response", requestId: "req_2", password: null },
];

describe("ApprovalServerMessageSchema", () => {
  for (const fixture of serverFixtures) {
    test(`accepts ${fixture.type}`, () => {
      const parsed = ApprovalServerMessageSchema.parse(fixture);
      expect(parsed.type).toBe(fixture.type);
    });
  }

  test("rejects unknown server message type", () => {
    const result = ApprovalServerMessageSchema.safeParse({ type: "foo" });
    expect(result.success).toBe(false);
  });

  test("rejects tool:request with missing required toolCall fields", () => {
    const result = ApprovalServerMessageSchema.safeParse({
      type: "tool:request",
      toolCall: { id: "x" },
    });
    expect(result.success).toBe(false);
  });
});

describe("ApprovalClientMessageSchema", () => {
  for (const fixture of clientFixtures) {
    test(`accepts ${fixture.type}`, () => {
      const parsed = ApprovalClientMessageSchema.parse(fixture);
      expect(parsed.type).toBe(fixture.type);
    });
  }

  test("rejects unknown client message type", () => {
    const result = ApprovalClientMessageSchema.safeParse({ type: "foo" });
    expect(result.success).toBe(false);
  });

  test("rejects sudo:response with missing password key", () => {
    // password must be present and either string|null
    const result = ApprovalClientMessageSchema.safeParse({
      type: "sudo:response",
      requestId: "x",
    });
    expect(result.success).toBe(false);
  });
});
