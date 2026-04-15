import { describe, it, expect } from "bun:test";
import { runChain } from "../../../services/tools/chainExecutor.js";
import type { ChainBindings } from "../../../services/tools/chainExecutor.js";

// Fake bindings that stand in for real tool proxies in tests.
function makeFakeBindings(overrides: Partial<ChainBindings> = {}): ChainBindings {
  return {
    read_file: async () => "file content",
    exec_command: async () => "command output",
    listTools: () => "read_file(...)\nexec_command(...)",
    ...overrides,
  } as ChainBindings;
}

describe("runChain", () => {
  it("returns the string value passed to return", async () => {
    const result = await runChain('return "hello world";', makeFakeBindings(), 5000);
    expect(result).toBe("hello world");
  });

  it("coerces non-string return value to string", async () => {
    const result = await runChain("return 42;", makeFakeBindings(), 5000);
    expect(result).toBe("42");
  });

  it("returns empty string for null/undefined return", async () => {
    const result = await runChain("return null;", makeFakeBindings(), 5000);
    expect(result).toBe("");
  });

  it("calls injected binding by name", async () => {
    let called = false;
    const bindings = makeFakeBindings({
      read_file: async () => { called = true; return "data"; },
    });
    await runChain('await read_file({}); return "done";', bindings, 5000);
    expect(called).toBe(true);
  });

  it("receives return value from binding call", async () => {
    const result = await runChain(
      'const r = await read_file({}); return r;',
      makeFakeBindings(),
      5000,
    );
    expect(result).toBe("file content");
  });

  it("supports Promise.all across multiple bindings", async () => {
    const result = await runChain(
      `const [a, b] = await Promise.all([read_file({}), exec_command({})]);
       return a + "|" + b;`,
      makeFakeBindings(),
      5000,
    );
    expect(result).toBe("file content|command output");
  });

  it("rejects on timeout", async () => {
    await expect(
      runChain(
        "await new Promise(r => setTimeout(r, 2000)); return 'done';",
        makeFakeBindings(),
        50,
      )
    ).rejects.toThrow("timed out");
  });

  it("propagates errors thrown inside the chain", async () => {
    await expect(
      runChain('throw new Error("boom");', makeFakeBindings(), 5000)
    ).rejects.toThrow("boom");
  });

  it("propagates errors thrown by a binding", async () => {
    const bindings = makeFakeBindings({
      read_file: async () => { throw new Error("tool failed"); },
    });
    await expect(
      runChain('await read_file({}); return "ok";', bindings, 5000)
    ).rejects.toThrow("tool failed");
  });

  it("listTools binding is callable and returns a string", async () => {
    const result = await runChain(
      "return listTools();",
      makeFakeBindings(),
      5000,
    );
    expect(typeof result).toBe("string");
    expect(result.length).toBeGreaterThan(0);
  });
});
