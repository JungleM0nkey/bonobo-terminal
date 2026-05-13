import { describe, it, expect } from "bun:test";
import { buildProcessHookHandlers } from "../../../../services/diagnostics/instrumentation/processHooks.js";

describe("processHooks handlers", () => {
  it("uncaughtException builds an emit input with stack + errorMessage", () => {
    const handlers = buildProcessHookHandlers();
    const input = handlers.handleException(new Error("boom"));
    expect(input.kind).toBe("process.uncaught");
    expect(input.level).toBe("error");
    expect(input.attrs.type).toBe("exception");
    expect(input.attrs.errorMessage).toBe("boom");
    expect(typeof input.attrs.stack).toBe("string");
  });

  it("unhandledRejection handles non-Error reasons", () => {
    const handlers = buildProcessHookHandlers();
    const input = handlers.handleRejection("string reason");
    expect(input.attrs.type).toBe("rejection");
    expect(input.attrs.errorMessage).toBe("string reason");
  });

  it("unhandledRejection captures Error stack + message", () => {
    const handlers = buildProcessHookHandlers();
    const input = handlers.handleRejection(new Error("rejected"));
    expect(input.kind).toBe("process.uncaught");
    expect(input.level).toBe("error");
    expect(input.attrs.type).toBe("rejection");
    expect(input.attrs.errorMessage).toBe("rejected");
    expect(typeof input.attrs.stack).toBe("string");
  });
});
