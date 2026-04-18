import { describe, it, expect } from "bun:test";
import { parseApprovalDecision } from "../../ws/approvalHandler.js";

describe("parseApprovalDecision", () => {
  it("treats tool:approve as approve", () => {
    expect(parseApprovalDecision({ type: "tool:approve" })).toBe("approve");
  });

  it("treats tool:approve-all-remaining as approve-all-remaining", () => {
    expect(parseApprovalDecision({ type: "tool:approve-all-remaining" })).toBe("approve-all-remaining");
  });

  it("treats tool:deny as reject", () => {
    expect(parseApprovalDecision({ type: "tool:deny" })).toBe("reject");
  });

  it("returns null for unknown message types", () => {
    expect(parseApprovalDecision({ type: "sudo:response" })).toBeNull();
    expect(parseApprovalDecision({})).toBeNull();
  });
});
