import { describe, it, expect, beforeEach } from "bun:test";
import {
  trackedTask,
  getTrackedTaskStats,
  resetTrackedTaskStats,
} from "../../utils/trackedTask.js";

describe("trackedTask", () => {
  beforeEach(() => resetTrackedTaskStats());

  it("increments started + completed on success", async () => {
    await trackedTask(Promise.resolve("ok"), "test:success");
    const stats = getTrackedTaskStats();
    expect(stats["test:success"].started).toBe(1);
    expect(stats["test:success"].completed).toBe(1);
    expect(stats["test:success"].failed).toBe(0);
    expect(stats["test:success"].lastError).toBeNull();
    expect(typeof stats["test:success"].lastRunAt).toBe("number");
  });

  it("increments started + failed on rejection, captures lastError", async () => {
    await trackedTask(Promise.reject(new Error("boom")), "test:fail");
    const stats = getTrackedTaskStats();
    expect(stats["test:fail"].started).toBe(1);
    expect(stats["test:fail"].failed).toBe(1);
    expect(stats["test:fail"].completed).toBe(0);
    expect(stats["test:fail"].lastError).toContain("boom");
  });

  it("isolates counters per label", async () => {
    await trackedTask(Promise.resolve(1), "label:a");
    await trackedTask(Promise.resolve(2), "label:b");
    await trackedTask(Promise.reject(new Error("x")), "label:b");
    const stats = getTrackedTaskStats();
    expect(stats["label:a"].completed).toBe(1);
    expect(stats["label:b"].completed).toBe(1);
    expect(stats["label:b"].failed).toBe(1);
  });

  it("never throws — caller can ignore the returned promise", () => {
    const result = trackedTask(Promise.reject(new Error("x")), "label:nothrow");
    expect(result).toBeInstanceOf(Promise);
  });

  it("resetTrackedTaskStats clears everything", async () => {
    await trackedTask(Promise.resolve(), "test:reset");
    resetTrackedTaskStats();
    expect(getTrackedTaskStats()).toEqual({});
  });
});
