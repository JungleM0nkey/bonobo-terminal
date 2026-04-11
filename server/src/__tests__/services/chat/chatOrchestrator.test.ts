/**
 * Unit tests for chatOrchestrator helper functions.
 */
import { describe, it, expect } from "bun:test";
import { isCliDiscoveryCommand as _isCliDiscoveryCommand } from "../../../services/chat/roundExecutor.js";

describe("isCliDiscoveryCommand", () => {
  // --- Should match (discovery commands) ---

  it("matches ocli commands with query", () => {
    expect(_isCliDiscoveryCommand("ocli commands --query 'list repos'")).toBe(true);
    expect(_isCliDiscoveryCommand("ocli commands --query test --limit 5")).toBe(true);
  });

  it("matches ocli commands bare", () => {
    expect(_isCliDiscoveryCommand("ocli commands")).toBe(true);
  });

  it("matches ocli --help for a command", () => {
    expect(_isCliDiscoveryCommand("ocli repos_search --help")).toBe(true);
    expect(_isCliDiscoveryCommand("ocli user_create --help")).toBe(true);
  });

  it("matches mcp2cli --list with url", () => {
    expect(_isCliDiscoveryCommand("mcp2cli --mcp http://localhost:11235 --list")).toBe(true);
  });

  it("matches mcp2cli --list with transport", () => {
    expect(
      _isCliDiscoveryCommand("mcp2cli --mcp http://x.com/mcp --transport auto --list"),
    ).toBe(true);
  });

  it("matches mcp2cli tool --help", () => {
    expect(
      _isCliDiscoveryCommand("mcp2cli --mcp http://x.com/mcp web-search --help"),
    ).toBe(true);
  });

  // --- Should NOT match (execution commands) ---

  it("rejects ocli execution commands", () => {
    expect(_isCliDiscoveryCommand("ocli repos_search --q test --limit 5")).toBe(false);
    expect(_isCliDiscoveryCommand("ocli user_create --name foo")).toBe(false);
  });

  it("rejects mcp2cli execution commands", () => {
    expect(
      _isCliDiscoveryCommand("mcp2cli --mcp http://x.com/mcp web-search --query test"),
    ).toBe(false);
  });

  it("rejects commands that are not ocli or mcp2cli", () => {
    expect(_isCliDiscoveryCommand("echo ocli commands")).toBe(false);
    expect(_isCliDiscoveryCommand("ls -la")).toBe(false);
    expect(_isCliDiscoveryCommand("curl http://localhost")).toBe(false);
  });

  it("rejects undefined and empty", () => {
    expect(_isCliDiscoveryCommand(undefined)).toBe(false);
    expect(_isCliDiscoveryCommand("")).toBe(false);
  });

  it("rejects --help buried after tool arguments", () => {
    // --help after arguments should not match (it's an arg value, not a flag)
    expect(
      _isCliDiscoveryCommand("ocli repos_search --q help --help-is-value"),
    ).toBe(false);
  });
});
