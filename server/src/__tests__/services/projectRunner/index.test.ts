import { describe, test, expect } from "bun:test";
import * as bar from "../../../services/projectRunner/index.js";

describe("projectRunner barrel", () => {
  test("exports core function surface", () => {
    expect(typeof bar.createRunnerStore).toBe("function");
    expect(typeof bar.createRunnerRegistry).toBe("function");
    expect(typeof bar.startRunner).toBe("function");
    expect(typeof bar.stopRunner).toBe("function");
    expect(typeof bar.restartRunner).toBe("function");
    expect(typeof bar.detectRunConfigs).toBe("function");
    expect(typeof bar.proxyPreviewHttp).toBe("function");
    expect(typeof bar.proxyPreviewWs).toBe("function");
    expect(typeof bar.validatePreviewToken).toBe("function");
    expect(typeof bar.sealCookieHeader).toBe("function");
  });

  test("singletons are accessible", () => {
    expect(typeof bar.getRunnerStore).toBe("function");
    expect(typeof bar.getRunnerRegistry).toBe("function");
    // Singletons should be the same instance on repeated calls
    expect(bar.getRunnerRegistry()).toBe(bar.getRunnerRegistry());
  });

  test("registerProjectRunnerShutdown can be called without throwing", () => {
    // Just verifies it exists and registers handlers cleanly; we don't fire signals here.
    expect(typeof bar.registerProjectRunnerShutdown).toBe("function");
    bar.registerProjectRunnerShutdown(); // should not throw on repeated invocation either
    bar.registerProjectRunnerShutdown(); // idempotent — should not stack handlers
  });
});
