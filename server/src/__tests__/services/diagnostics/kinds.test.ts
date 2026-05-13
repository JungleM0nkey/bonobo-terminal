import { describe, it, expect } from "bun:test";
import {
  EVENT_KINDS, isKnownKind, captureFloorForKind, shouldCapture,
} from "../../../services/diagnostics/kinds.js";

describe("kinds registry", () => {
  it("includes the v1 taxonomy", () => {
    const expected = [
      "app.startup","app.shutdown","request.http","chat.round","chat.max-rounds-hit",
      "chat.stuck-detected","tool.call","llama.spawn","llama.crash","llama.adopt",
      "download.state","install-run.phase","mcp.connect","mcp.disconnect",
      "pty.spawn","pty.exit","sse.error","ws.drop","process.uncaught",
      "frontend.error-boundary","frontend.uncaught","frontend.api-error",
      "frontend.ws-drop","frontend.user-action",
    ];
    for (const k of expected) expect(EVENT_KINDS).toContain(k);
  });

  it("isKnownKind rejects unregistered kinds", () => {
    expect(isKnownKind("llama.crash")).toBe(true);
    expect(isKnownKind("totally.made.up")).toBe(false);
  });

  it("captureFloorForKind matches spec §4.2", () => {
    expect(captureFloorForKind("process.uncaught")).toBe("errors");
    expect(captureFloorForKind("ws.drop")).toBe("info");
    expect(captureFloorForKind("request.http")).toBe("debug");
  });

  it("shouldCapture gates by configured level", () => {
    expect(shouldCapture("process.uncaught", "off")).toBe(false);
    expect(shouldCapture("process.uncaught", "errors")).toBe(true);
    expect(shouldCapture("chat.round", "errors")).toBe(false);
    expect(shouldCapture("chat.round", "info")).toBe(true);
    expect(shouldCapture("request.http", "info")).toBe(false);
    expect(shouldCapture("request.http", "debug")).toBe(true);
  });
});
