import { describe, it, expect } from "bun:test";
import { createRedactor } from "../../../services/diagnostics/redactor.js";

const POLICY = {
  stripKeys: ["apikey", "authorization"],
  stripPatterns: [
    "Authorization:\\s*Bearer\\s+\\S+",
    "sk-[A-Za-z0-9]{20,}",
  ],
  stripPathFragments: ["/.env"],
  truncate: { stringMax: 50, stackFramesMax: 5 },
};

describe("redactor", () => {
  it("strips configured keys regardless of value", () => {
    const r = createRedactor(POLICY);
    const out = r({ apiKey: "sk-test12345678901234567890", path: "/api/foo" });
    expect(out.apiKey).toBe("[REDACTED]");
    expect(out.path).toBe("/api/foo");
  });

  it("strips matching patterns in string values", () => {
    const r = createRedactor(POLICY);
    const out = r({ headers: "Authorization: Bearer sk-test12345678901234567890" });
    expect(out.headers).not.toContain("sk-test");
    expect(out.headers).toContain("[REDACTED]");
  });

  it("redacts path fragments anywhere in the value", () => {
    const r = createRedactor(POLICY);
    const out = r({ cwd: "/home/user/.env.local" });
    expect(out.cwd).not.toContain(".env");
  });

  it("recurses into nested objects and arrays", () => {
    const r = createRedactor(POLICY);
    const out = r({
      level1: { apiKey: "leaked", inner: [{ authorization: "bearer abc" }] },
    });
    const level1 = out.level1 as Record<string, unknown>;
    expect(level1.apiKey).toBe("[REDACTED]");
    const inner = level1.inner as Array<Record<string, unknown>>;
    expect(inner[0].authorization).toBe("[REDACTED]");
  });

  it("truncates strings beyond stringMax", () => {
    const r = createRedactor(POLICY);
    const out = r({ blob: "a".repeat(200) });
    expect((out.blob as string).length).toBeLessThanOrEqual(60);
    expect(out.blob).toContain("[truncated");
  });

  it("survives invalid regex without throwing", () => {
    const r = createRedactor({ ...POLICY, stripPatterns: ["[invalid", "sk-\\w+"] });
    const out = r({ token: "sk-aaaaaaaaaaaaaa" });
    expect(out.token).toBe("[REDACTED]");
  });
});
