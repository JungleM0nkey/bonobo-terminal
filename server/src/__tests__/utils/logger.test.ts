import { describe, it, expect } from "bun:test";
import { createLogger } from "../../utils/logger.js";

describe("createLogger", () => {
  it("returns an object with debug, info, warn, error methods", () => {
    const logger = createLogger("test");
    expect(logger).toBeDefined();
    expect(typeof logger.debug).toBe("function");
    expect(typeof logger.info).toBe("function");
    expect(typeof logger.warn).toBe("function");
    expect(typeof logger.error).toBe("function");
  });

  it("has exactly four log method keys", () => {
    const logger = createLogger("test");
    const keys = Object.keys(logger).sort();
    expect(keys).toEqual(["debug", "error", "info", "warn"]);
  });

  it("does not throw when calling debug()", () => {
    const logger = createLogger("test");
    expect(() => logger.debug("debug message")).not.toThrow();
  });

  it("does not throw when calling info()", () => {
    const logger = createLogger("test");
    expect(() => logger.info("info message")).not.toThrow();
  });

  it("does not throw when calling warn()", () => {
    const logger = createLogger("test");
    expect(() => logger.warn("warn message")).not.toThrow();
  });

  it("does not throw when calling error()", () => {
    const logger = createLogger("test");
    expect(() => logger.error("error message")).not.toThrow();
  });

  it("does not throw when passing an optional convId", () => {
    const logger = createLogger("test");
    expect(() => logger.info("msg with convId", "conv-123")).not.toThrow();
    expect(() => logger.debug("msg with convId", "conv-456")).not.toThrow();
    expect(() => logger.warn("msg with convId", "conv-789")).not.toThrow();
    expect(() => logger.error("msg with convId", "conv-000")).not.toThrow();
  });

  it("accepts arbitrary tag names without throwing", () => {
    expect(() => createLogger("")).not.toThrow();
    expect(() => createLogger("my-service")).not.toThrow();
    expect(() => createLogger("CamelCase")).not.toThrow();
    expect(() => createLogger("with spaces")).not.toThrow();
  });

  it("creates independent logger instances", () => {
    const loggerA = createLogger("a");
    const loggerB = createLogger("b");
    expect(loggerA).not.toBe(loggerB);
  });
});
