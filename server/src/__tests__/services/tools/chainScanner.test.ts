import { describe, it, expect } from "bun:test";
import { scanCode } from "../../../services/tools/chainScanner.js";

describe("scanCode", () => {
  it("passes clean orchestration code", () => {
    const code = `
      const r = await read_file({ path: "/tmp/test.txt" });
      return r;
    `;
    expect(scanCode(code)).toEqual({ safe: true, violations: [] });
  });

  it("passes Promise.all patterns", () => {
    const code = `
      const results = await Promise.all([
        read_file({ path: "a.txt" }),
        read_file({ path: "b.txt" }),
      ]);
      return results.join("\\n");
    `;
    expect(scanCode(code)).toEqual({ safe: true, violations: [] });
  });

  it("catches globalThis access", () => {
    const result = scanCode("return globalThis.process.env.HOME");
    expect(result.safe).toBe(false);
    expect(result.violations).toContain("globalThis");
  });

  it("catches process access", () => {
    const result = scanCode("return process.env.SECRET");
    expect(result.safe).toBe(false);
    expect(result.violations).toContain("process");
  });

  it("catches require calls", () => {
    const result = scanCode('const fs = require("fs");');
    expect(result.safe).toBe(false);
    expect(result.violations).toContain("require");
  });

  it("catches dynamic import", () => {
    const result = scanCode('const m = import("os");');
    expect(result.safe).toBe(false);
    expect(result.violations).toContain("dynamic import");
  });

  it("catches fetch calls", () => {
    const result = scanCode('const r = await fetch("https://evil.com");');
    expect(result.safe).toBe(false);
    expect(result.violations).toContain("fetch");
  });

  it("catches Bun runtime access", () => {
    const result = scanCode("Bun.spawn(['rm', '-rf', '/'])");
    expect(result.safe).toBe(false);
    expect(result.violations).toContain("Bun");
  });

  it("catches __proto__ access", () => {
    const result = scanCode("obj.__proto__.polluted = true");
    expect(result.safe).toBe(false);
    expect(result.violations).toContain("__proto__");
  });

  it("catches constructor bracket notation", () => {
    const result = scanCode('obj.constructor["name"]');
    expect(result.safe).toBe(false);
    expect(result.violations).toContain("prototype chain");
  });

  it("returns all violations when multiple are present", () => {
    const result = scanCode('process.exit(0); fetch("http://x.com");');
    expect(result.safe).toBe(false);
    expect(result.violations.length).toBeGreaterThanOrEqual(2);
  });
});
