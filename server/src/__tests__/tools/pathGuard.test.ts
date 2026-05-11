import { describe, it, expect, beforeAll, afterAll } from "bun:test";
import { mkdirSync, writeFileSync, rmSync } from "fs";
import { join } from "path";
import {
  validateRemotePath,
  validatePath,
  validatePathForWrite,
} from "../../tools/pathGuard.js";

// ── validateRemotePath ──────────────────────────────────────────────

describe("validateRemotePath", () => {
  it("rejects paths with null bytes", () => {
    const result = validateRemotePath("/home/user/\0evil");
    expect(result).toBeString();
    expect(result).toContain("null byte");
  });

  it("rejects non-absolute (relative) paths", () => {
    const result = validateRemotePath("relative/path");
    expect(result).toBeString();
    expect(result).toContain("absolute");
  });

  it("blocks /proc prefix", () => {
    const result = validateRemotePath("/proc/cpuinfo");
    expect(result).toBeString();
    expect(result).toContain("not permitted");
  });

  it("blocks /sys prefix", () => {
    const result = validateRemotePath("/sys/class/net");
    expect(result).toBeString();
    expect(result).toContain("not permitted");
  });

  it("blocks /dev prefix", () => {
    const result = validateRemotePath("/dev/sda");
    expect(result).toBeString();
    expect(result).toContain("not permitted");
  });

  it("blocks exact /proc path (no trailing slash)", () => {
    const result = validateRemotePath("/proc");
    expect(result).toBeString();
    expect(result).toContain("not permitted");
  });

  it("blocks traversal that normalizes into /proc", () => {
    const result = validateRemotePath("/home/../proc/cpuinfo");
    expect(result).toBeString();
    expect(result).toContain("not permitted");
  });

  it("blocks /proc/self/environ via traversal", () => {
    const result = validateRemotePath("/proc/self/environ");
    expect(result).toBeString();
    expect(result).toContain("not permitted");
  });

  it("allows valid absolute paths like /home/user/file.txt", () => {
    const result = validateRemotePath("/home/user/file.txt");
    expect(result).toBeNull();
  });

  it("allows /tmp/something", () => {
    const result = validateRemotePath("/tmp/something");
    expect(result).toBeNull();
  });

  it("allows /var/log/syslog", () => {
    const result = validateRemotePath("/var/log/syslog");
    expect(result).toBeNull();
  });

  it("allows paths that merely contain blocked names as substrings", () => {
    // /home/processor is not under /proc
    const result = validateRemotePath("/home/processor/data");
    expect(result).toBeNull();
  });
});

// ── validatePath ────────────────────────────────────────────────────

describe("validatePath", () => {
  const testDir = join("/tmp", `pathGuard-test-${process.pid}`);
  const innerDir = join(testDir, "subdir");
  const innerFile = join(innerDir, "file.txt");

  beforeAll(() => {
    mkdirSync(innerDir, { recursive: true });
    writeFileSync(innerFile, "hello");
  });

  afterAll(() => {
    rmSync(testDir, { recursive: true, force: true });
  });

  it("allows paths inside baseCwd", () => {
    const result = validatePath(testDir, innerFile);
    expect(result).toBeNull();
  });

  it("allows relative paths that resolve inside baseCwd", () => {
    const result = validatePath(testDir, "subdir/file.txt");
    expect(result).toBeNull();
  });

  it("rejects paths outside baseCwd", () => {
    const result = validatePath(testDir, "/etc/passwd");
    expect(result).toBeString();
    expect(result).toContain("outside the conversation cwd");
  });

  it("rejects paths with .. traversal that escape baseCwd", () => {
    const result = validatePath(testDir, "../../../etc/passwd");
    expect(result).toBeString();
  });

  it("returns error for nonexistent files", () => {
    const result = validatePath(testDir, "does-not-exist.txt");
    expect(result).toBeString();
    expect(result).toContain("not found");
  });
});

// ── validatePathForWrite ────────────────────────────────────────────

describe("validatePathForWrite", () => {
  const testDir = join("/tmp", `pathGuard-write-test-${process.pid}`);
  const innerDir = join(testDir, "subdir");
  const existingFile = join(innerDir, "existing.txt");

  beforeAll(() => {
    mkdirSync(innerDir, { recursive: true });
    writeFileSync(existingFile, "existing content");
  });

  afterAll(() => {
    rmSync(testDir, { recursive: true, force: true });
  });

  it("allows writing to existing paths inside baseCwd", () => {
    const result = validatePathForWrite(testDir, existingFile);
    expect(result).toBeNull();
  });

  it("allows writing to nonexistent files in existing directories inside baseCwd", () => {
    const result = validatePathForWrite(testDir, join(innerDir, "new-file.txt"));
    expect(result).toBeNull();
  });

  it("allows relative nonexistent file path inside baseCwd", () => {
    const result = validatePathForWrite(testDir, "subdir/another-new.txt");
    expect(result).toBeNull();
  });

  it("rejects paths outside baseCwd", () => {
    const result = validatePathForWrite(testDir, "/etc/shadow");
    expect(result).toBeString();
    expect(result).toContain("outside the conversation cwd");
  });

  it("rejects traversal paths that escape baseCwd", () => {
    const result = validatePathForWrite(testDir, "../../etc/shadow");
    expect(result).toBeString();
  });
});
