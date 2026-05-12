import { describe, it, expect, beforeEach } from "bun:test";
import {
  parseApprovalDecision,
  setApproveAllForTurn,
  clearApproveAllForTurn,
  isApproveAllForTurn,
} from "../../ws/approvalHandler.js";

describe("parseApprovalDecision", () => {
  it("treats tool:approve as approve", () => {
    expect(parseApprovalDecision({ type: "tool:approve" })).toBe("approve");
  });

  it("treats tool:approve-all-remaining as approve-all-remaining", () => {
    expect(parseApprovalDecision({ type: "tool:approve-all-remaining" })).toBe("approve-all-remaining");
  });

  it("treats tool:approve-all-turn as approve-all-turn", () => {
    expect(parseApprovalDecision({ type: "tool:approve-all-turn" })).toBe("approve-all-turn");
  });

  it("treats tool:deny as reject", () => {
    expect(parseApprovalDecision({ type: "tool:deny" })).toBe("reject");
  });

  it("returns null for unknown message types", () => {
    expect(parseApprovalDecision({ type: "sudo:response" })).toBeNull();
    expect(parseApprovalDecision({})).toBeNull();
  });
});

describe("approve-all-for-turn flag lifecycle", () => {
  // Each test runs against an isolated convId so state from a previous case
  // can't leak. clearApproveAllForTurn at the top is belt-and-suspenders.
  beforeEach(() => {
    clearApproveAllForTurn("conv-A");
    clearApproveAllForTurn("conv-B");
  });

  it("defaults to false for a fresh convId", () => {
    expect(isApproveAllForTurn("conv-A")).toBe(false);
  });

  it("set + read round-trip", () => {
    setApproveAllForTurn("conv-A");
    expect(isApproveAllForTurn("conv-A")).toBe(true);
  });

  it("flag is scoped per convId — setting A does not leak to B", () => {
    setApproveAllForTurn("conv-A");
    expect(isApproveAllForTurn("conv-A")).toBe(true);
    expect(isApproveAllForTurn("conv-B")).toBe(false);
  });

  it("clear resets the flag", () => {
    setApproveAllForTurn("conv-A");
    clearApproveAllForTurn("conv-A");
    expect(isApproveAllForTurn("conv-A")).toBe(false);
  });

  it("clearing an unset convId is a no-op (doesn't throw)", () => {
    expect(() => clearApproveAllForTurn("never-set")).not.toThrow();
    expect(isApproveAllForTurn("never-set")).toBe(false);
  });
});
