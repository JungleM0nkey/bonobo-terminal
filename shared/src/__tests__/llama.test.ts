/**
 * Round-trip tests for llama endpoint schemas.
 */

import { describe, expect, test } from "bun:test";
import {
  LlamaConfigSchema,
  CrashRecordSchema,
  LlamaStatusSchema,
  SpeedTestLatestSchema,
} from "../llama.js";

describe("LlamaConfigSchema", () => {
  const fixture = {
    binary: "/usr/local/bin/llama-server",
    model: "/home/user/models/qwen.gguf",
    port: 8080,
    extraArgs: ["--ctx-size", "32768"],
    activePresetId: "qwen3-8b",
    routerMode: false,
  };

  test("accepts full config", () => {
    expect(() => LlamaConfigSchema.parse(fixture)).not.toThrow();
  });

  test("accepts config with authToken", () => {
    const result = LlamaConfigSchema.parse({ ...fixture, authToken: "tok_abc" });
    expect(result.authToken).toBe("tok_abc");
  });

  test("accepts null activePresetId", () => {
    const result = LlamaConfigSchema.parse({ ...fixture, activePresetId: null });
    expect(result.activePresetId).toBeNull();
  });

  test("passes through unknown fields", () => {
    const result = LlamaConfigSchema.parse({ ...fixture, newField: "future" });
    expect((result as Record<string, unknown>).newField).toBe("future");
  });

  test("rejects missing port", () => {
    const { port: _, ...rest } = fixture;
    expect(LlamaConfigSchema.safeParse(rest).success).toBe(false);
  });
});

describe("CrashRecordSchema", () => {
  const fixture = {
    timestamp: 1745600000000,
    exitCode: 134,
    signal: "SIGABRT",
    uptimeMs: 12000,
    autoRestarted: true,
    presetId: "qwen3-8b",
  };

  test("accepts valid record", () => {
    expect(() => CrashRecordSchema.parse(fixture)).not.toThrow();
  });

  test("accepts null exitCode and presetId", () => {
    const result = CrashRecordSchema.parse({ ...fixture, exitCode: null, presetId: null });
    expect(result.exitCode).toBeNull();
    expect(result.presetId).toBeNull();
  });

  test("rejects missing autoRestarted", () => {
    const { autoRestarted: _, ...rest } = fixture;
    expect(CrashRecordSchema.safeParse(rest).success).toBe(false);
  });
});

describe("LlamaStatusSchema", () => {
  test("accepts status with crashHistory", () => {
    const fixture = {
      status: "error",
      pid: null,
      error: "Process exited with code 134",
      config: { binary: "/usr/local/bin/llama-server", model: "qwen.gguf", port: 8080, extraArgs: [], activePresetId: null, routerMode: false },
      crashHistory: [
        { timestamp: 1745600000000, exitCode: 134, signal: "SIGABRT", uptimeMs: 12000, autoRestarted: true, presetId: null },
      ],
    };
    const result = LlamaStatusSchema.parse(fixture);
    expect(result.crashHistory).toHaveLength(1);
  });

  test("accepts status without crashHistory", () => {
    const result = LlamaStatusSchema.parse({ status: "running", pid: 12345 });
    expect(result.crashHistory).toBeUndefined();
  });

  test("passes through config and extra fields", () => {
    const result = LlamaStatusSchema.parse({ status: "stopped", pid: null, config: { port: 8080 } });
    expect((result as Record<string, unknown>).config).toBeDefined();
  });
});

describe("SpeedTestLatestSchema", () => {
  test("accepts record of speeds", () => {
    const result = SpeedTestLatestSchema.parse({ "qwen3-8b": 84.5, "qwen3-32b": 21.0 });
    expect(result["qwen3-8b"]).toBe(84.5);
  });

  test("accepts empty record", () => {
    expect(() => SpeedTestLatestSchema.parse({})).not.toThrow();
  });

  test("rejects non-number value", () => {
    expect(SpeedTestLatestSchema.safeParse({ "qwen3-8b": "fast" }).success).toBe(false);
  });
});
