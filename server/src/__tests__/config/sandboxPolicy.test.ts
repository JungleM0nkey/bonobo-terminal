/**
 * Unit tests for sandboxPolicy — resource clamping, extension mapping,
 * input path validation, bwrap argument building, and sensitive patterns.
 */
import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { mkdirSync, writeFileSync, symlinkSync, rmSync, existsSync } from "fs";
import { join } from "path";
import {
  clampLimits,
  getExtension,
  validateInputPaths,
  buildBwrapArgs,
  resolveInterpreters,
  SENSITIVE_PATTERNS,
} from "../../config/sandboxPolicy.js";

// ---------------------------------------------------------------------------
// clampLimits
// ---------------------------------------------------------------------------

describe("clampLimits", () => {
  it("defaults timeout_s to 60 when omitted", () => {
    const result = clampLimits({});
    expect(result.timeout_s).toBe(60);
  });

  it("clamps timeout_s to max 300", () => {
    const result = clampLimits({ timeout_s: 999 });
    expect(result.timeout_s).toBe(300);
  });

  it("defaults max_output to 20000 when omitted", () => {
    const result = clampLimits({});
    expect(result.max_output).toBe(20_000);
  });

  it("clamps max_output to max 100000", () => {
    const result = clampLimits({ max_output: 500_000 });
    expect(result.max_output).toBe(100_000);
  });

  it("accepts values within range unchanged", () => {
    const result = clampLimits({ timeout_s: 120, max_output: 50_000 });
    expect(result.timeout_s).toBe(120);
    expect(result.max_output).toBe(50_000);
  });

  it("clamps negative timeout to 1", () => {
    const result = clampLimits({ timeout_s: -10 });
    expect(result.timeout_s).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// getExtension
// ---------------------------------------------------------------------------

describe("getExtension", () => {
  it("returns .py for python", () => {
    expect(getExtension("python")).toBe(".py");
  });

  it("returns .sh for bash", () => {
    expect(getExtension("bash")).toBe(".sh");
  });

  it("returns .js for javascript", () => {
    expect(getExtension("javascript")).toBe(".js");
  });

  it("returns .ts for typescript", () => {
    expect(getExtension("typescript")).toBe(".ts");
  });
});

// ---------------------------------------------------------------------------
// validateInputPaths
// ---------------------------------------------------------------------------

describe("validateInputPaths", () => {
  const testDir = join("/tmp", `sandbox-test-${process.pid}`);
  const innerDir = join(testDir, "inner");
  const validFile = join(innerDir, "data.txt");
  const symlinkInside = join(innerDir, "link-inside");
  const symlinkEscape = join(innerDir, "link-escape");

  beforeEach(() => {
    mkdirSync(innerDir, { recursive: true });
    writeFileSync(validFile, "test data");

    // Symlink pointing to another file within the allowed root
    const otherFile = join(innerDir, "other.txt");
    writeFileSync(otherFile, "other data");
    symlinkSync(otherFile, symlinkInside);

    // Symlink pointing outside the allowed root (to /etc/hostname)
    if (existsSync("/etc/hostname")) {
      symlinkSync("/etc/hostname", symlinkEscape);
    }
  });

  afterEach(() => {
    rmSync(testDir, { recursive: true, force: true });
  });

  it("accepts paths within allowed roots", () => {
    const result = validateInputPaths([validFile], [testDir]);
    expect(result.valid).toHaveLength(1);
    expect(result.invalid).toHaveLength(0);
    expect(result.valid[0]).toContain("data.txt");
  });

  it("rejects paths outside allowed roots", () => {
    // /etc/passwd should exist on Linux
    expect(existsSync("/etc/passwd")).toBe(true);
    const result = validateInputPaths(["/etc/passwd"], [testDir]);
    expect(result.valid).toHaveLength(0);
    expect(result.invalid).toHaveLength(1);
    expect(result.invalid[0].reason).toContain("outside allowed directories");
  });

  it("rejects empty strings", () => {
    const result = validateInputPaths([""], [testDir]);
    expect(result.valid).toHaveLength(0);
    expect(result.invalid).toHaveLength(1);
    expect(result.invalid[0].reason).toContain("empty or invalid");
  });

  it("rejects non-existent paths", () => {
    const result = validateInputPaths(["/tmp/does-not-exist-xyz-123"], [testDir]);
    expect(result.valid).toHaveLength(0);
    expect(result.invalid).toHaveLength(1);
    expect(result.invalid[0].reason).toContain("does not exist");
  });

  it("handles symlink within allowed dir", () => {
    const result = validateInputPaths([symlinkInside], [testDir]);
    expect(result.valid).toHaveLength(1);
    expect(result.invalid).toHaveLength(0);
  });

  it("handles symlink escape", () => {
    if (!existsSync("/etc/hostname")) {
      // Skip if /etc/hostname doesn't exist (shouldn't happen on Linux)
      return;
    }
    const result = validateInputPaths([symlinkEscape], [testDir]);
    expect(result.valid).toHaveLength(0);
    expect(result.invalid).toHaveLength(1);
    expect(result.invalid[0].reason).toContain("outside allowed directories");
  });

  it("returns resolved paths (not original symlink paths) in the valid array", () => {
    const result = validateInputPaths([symlinkInside], [testDir]);
    expect(result.valid).toHaveLength(1);
    // The valid path should be the resolved target, not the symlink itself
    expect(result.valid[0]).not.toContain("link-inside");
    expect(result.valid[0]).toContain("other.txt");
  });
});

// ---------------------------------------------------------------------------
// buildBwrapArgs
// ---------------------------------------------------------------------------

describe("buildBwrapArgs", () => {
  const testDir = join("/tmp", `sandbox-bwrap-${process.pid}`);
  const scriptFile = join(testDir, "test-script.py");
  const scratchDir = join(testDir, "scratch");
  const cwdDir = join(testDir, "project");

  beforeEach(() => {
    mkdirSync(scratchDir, { recursive: true });
    mkdirSync(cwdDir, { recursive: true });
    writeFileSync(scriptFile, "print('hello')");
  });

  afterEach(() => {
    rmSync(testDir, { recursive: true, force: true });
  });

  it("includes system mounts (/usr, /lib, /proc, /dev, /bin symlink)", () => {
    const args = buildBwrapArgs({
      language: "python",
      scriptPath: scriptFile,
      scratchDir,
    });
    expect(args).toContain("/usr");
    expect(args).toContain("/lib");
    expect(args).toContain("/proc");
    expect(args).toContain("/dev");

    // Check for --symlink usr/bin /bin
    const symlinkIdx = args.indexOf("--symlink");
    expect(symlinkIdx).toBeGreaterThan(-1);
    expect(args[symlinkIdx + 1]).toBe("usr/bin");
    expect(args[symlinkIdx + 2]).toBe("/bin");
  });

  it("includes script mount at /sandbox/script.<ext>", () => {
    const args = buildBwrapArgs({
      language: "python",
      scriptPath: scriptFile,
      scratchDir,
    });
    expect(args).toContain(`/sandbox/script.py`);
    // The script path should be mounted via --ro-bind
    const scriptIdx = args.indexOf(scriptFile);
    expect(scriptIdx).toBeGreaterThan(-1);
    expect(args[scriptIdx - 1]).toBe("--ro-bind");
    expect(args[scriptIdx + 1]).toBe("/sandbox/script.py");
  });

  it("includes output mount (--bind scratchDir /output)", () => {
    const args = buildBwrapArgs({
      language: "python",
      scriptPath: scriptFile,
      scratchDir,
    });
    const bindIdx = args.indexOf(scratchDir);
    expect(bindIdx).toBeGreaterThan(-1);
    expect(args[bindIdx - 1]).toBe("--bind");
    expect(args[bindIdx + 1]).toBe("/output");
  });

  it("mounts inputs at /input/<basename>", () => {
    const inputFile = join(testDir, "input-data.csv");
    writeFileSync(inputFile, "a,b,c");
    const args = buildBwrapArgs({
      language: "python",
      scriptPath: scriptFile,
      scratchDir,
      inputs: [inputFile],
    });
    expect(args).toContain(inputFile);
    expect(args).toContain("/input/input-data.csv");
  });

  it("mounts CWD at /workspace when no inputs", () => {
    const args = buildBwrapArgs({
      language: "python",
      scriptPath: scriptFile,
      scratchDir,
      cwd: cwdDir,
    });
    const cwdIdx = args.indexOf(cwdDir);
    expect(cwdIdx).toBeGreaterThan(-1);
    expect(args[cwdIdx - 1]).toBe("--ro-bind");
    expect(args[cwdIdx + 1]).toBe("/workspace");
  });

  it("masks sensitive files after CWD bind", () => {
    // Create a .env file in the CWD so the masking logic activates
    const envFile = join(cwdDir, ".env");
    writeFileSync(envFile, "SECRET=hunter2");

    const args = buildBwrapArgs({
      language: "python",
      scriptPath: scriptFile,
      scratchDir,
      cwd: cwdDir,
    });

    // Find the CWD bind (--ro-bind cwd /workspace)
    const cwdBindIdx = args.indexOf(cwdDir);
    expect(cwdBindIdx).toBeGreaterThan(-1);

    // Find the sensitive mask (--ro-bind /dev/null /workspace/.env)
    const devNullIdx = args.indexOf("/dev/null", cwdBindIdx);
    expect(devNullIdx).toBeGreaterThan(-1);
    // The mask must come AFTER the CWD bind
    expect(devNullIdx).toBeGreaterThan(cwdBindIdx);
    expect(args[devNullIdx + 1]).toBe("/workspace/.env");
  });

  it("selects correct interpreter for python", () => {
    const interps = resolveInterpreters();
    const pythonPath = interps.python;
    if (!pythonPath) return; // skip if python not available

    const args = buildBwrapArgs({
      language: "python",
      scriptPath: scriptFile,
      scratchDir,
    });

    // After "--" separator, first arg is the interpreter
    const separatorIdx = args.indexOf("--");
    expect(separatorIdx).toBeGreaterThan(-1);
    expect(args[separatorIdx + 1]).toBe(pythonPath);
  });

  it("uses `bun run` for javascript/typescript", () => {
    const jsScript = join(testDir, "test-script.js");
    writeFileSync(jsScript, "console.log('hi')");

    const args = buildBwrapArgs({
      language: "javascript",
      scriptPath: jsScript,
      scratchDir,
    });

    const separatorIdx = args.indexOf("--");
    expect(separatorIdx).toBeGreaterThan(-1);
    // Should be: <bun-path> run /sandbox/script.js
    expect(args[separatorIdx + 2]).toBe("run");
    expect(args[separatorIdx + 3]).toBe("/sandbox/script.js");

    // Same for typescript
    const tsScript = join(testDir, "test-script.ts");
    writeFileSync(tsScript, "console.log('hi')");

    const tsArgs = buildBwrapArgs({
      language: "typescript",
      scriptPath: tsScript,
      scratchDir,
    });

    const tsSepIdx = tsArgs.indexOf("--");
    expect(tsArgs[tsSepIdx + 2]).toBe("run");
    expect(tsArgs[tsSepIdx + 3]).toBe("/sandbox/script.ts");
  });

  it("includes isolation flags (--die-with-parent, --new-session, --cap-drop ALL)", () => {
    const args = buildBwrapArgs({
      language: "python",
      scriptPath: scriptFile,
      scratchDir,
    });
    expect(args).toContain("--die-with-parent");
    expect(args).toContain("--new-session");

    const capDropIdx = args.indexOf("--cap-drop");
    expect(capDropIdx).toBeGreaterThan(-1);
    expect(args[capDropIdx + 1]).toBe("ALL");
  });
});

// ---------------------------------------------------------------------------
// SENSITIVE_PATTERNS
// ---------------------------------------------------------------------------

describe("SENSITIVE_PATTERNS", () => {
  it("contains .env", () => {
    expect(SENSITIVE_PATTERNS).toContain(".env");
  });

  it("contains .auth-token", () => {
    expect(SENSITIVE_PATTERNS).toContain(".auth-token");
  });

  it("contains credentials.json", () => {
    expect(SENSITIVE_PATTERNS).toContain("credentials.json");
  });

  it("does not contain normal source file patterns", () => {
    expect(SENSITIVE_PATTERNS).not.toContain("index.ts");
    expect(SENSITIVE_PATTERNS).not.toContain("package.json");
    expect(SENSITIVE_PATTERNS).not.toContain("README.md");
    expect(SENSITIVE_PATTERNS).not.toContain(".gitignore");
  });
});
