import { describe, it, expect } from "bun:test";
import {
  mkdirSync,
  writeFileSync,
  rmSync,
  existsSync,
  readFileSync,
  symlinkSync,
} from "fs";
import { join, dirname } from "path";
import { validateInputPaths } from "../../../config/sandboxPolicy.js";

// ---------------------------------------------------------------------------
// Check if bwrap is available on this system
// ---------------------------------------------------------------------------

function hasBwrap(): boolean {
  try {
    const result = Bun.spawnSync([
      "bwrap",
      "--ro-bind", "/usr", "/usr",
      "--ro-bind", "/lib", "/lib",
      "--ro-bind", "/lib64", "/lib64",
      "--symlink", "usr/bin", "/bin",
      "--proc", "/proc",
      "--dev", "/dev",
      "--", "/usr/bin/true",
    ]);
    return result.exitCode === 0;
  } catch {
    return false;
  }
}

const BWRAP_AVAILABLE = hasBwrap();

// ---------------------------------------------------------------------------
// Shared bwrap base arguments for sandbox tests
// ---------------------------------------------------------------------------

const baseArgs = [
  "--ro-bind", "/usr", "/usr",
  "--ro-bind", "/lib", "/lib",
  "--ro-bind", "/lib64", "/lib64",
  "--symlink", "usr/bin", "/bin",
  "--proc", "/proc",
  "--dev", "/dev",
  "--tmpfs", "/tmp",
  "--die-with-parent",
  "--new-session",
  "--cap-drop", "ALL",
];

// ---------------------------------------------------------------------------
// Sandbox integration tests (require bwrap)
// ---------------------------------------------------------------------------

describe.skipIf(!BWRAP_AVAILABLE)("sandbox integration", () => {
  it("bash echo captures stdout", async () => {
    const proc = Bun.spawn(
      ["bwrap", ...baseArgs, "--", "/bin/bash", "-c", "echo hello"],
      { stdout: "pipe", stderr: "pipe" },
    );
    const stdout = await new Response(proc.stdout).text();
    const exitCode = await proc.exited;
    expect(stdout.trim()).toBe("hello");
    expect(exitCode).toBe(0);
  });

  it("/home is not accessible inside sandbox", async () => {
    const proc = Bun.spawn(
      ["bwrap", ...baseArgs, "--", "/bin/bash", "-c", "ls /home 2>&1"],
      { stdout: "pipe", stderr: "pipe" },
    );
    await new Response(proc.stdout).text(); // drain
    const exitCode = await proc.exited;
    // /home doesn't exist in sandbox, so ls should fail
    expect(exitCode).not.toBe(0);
  });

  it("python can import standard libraries", async () => {
    const proc = Bun.spawn(
      [
        "bwrap", ...baseArgs,
        "--", "/usr/bin/python3", "-c",
        "import json, csv, os; print('OK')",
      ],
      { stdout: "pipe", stderr: "pipe" },
    );
    const stdout = await new Response(proc.stdout).text();
    const exitCode = await proc.exited;
    expect(stdout.trim()).toBe("OK");
    expect(exitCode).toBe(0);
  });

  it("reads from /input/ mount", async () => {
    const tmpDir = `/tmp/sandbox-test-input-${Date.now()}`;
    mkdirSync(tmpDir, { recursive: true });
    writeFileSync(join(tmpDir, "data.txt"), "test-content");

    try {
      const proc = Bun.spawn(
        [
          "bwrap", ...baseArgs,
          "--ro-bind", join(tmpDir, "data.txt"), "/input/data.txt",
          "--", "/bin/bash", "-c", "cat /input/data.txt",
        ],
        { stdout: "pipe", stderr: "pipe" },
      );
      const stdout = await new Response(proc.stdout).text();
      const exitCode = await proc.exited;
      expect(stdout.trim()).toBe("test-content");
      expect(exitCode).toBe(0);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("writes to /output/ and files appear on host", async () => {
    const tmpDir = `/tmp/sandbox-test-output-${Date.now()}`;
    const scratchDir = join(tmpDir, "output");
    mkdirSync(scratchDir, { recursive: true });

    try {
      const proc = Bun.spawn(
        [
          "bwrap", ...baseArgs,
          "--bind", scratchDir, "/output",
          "--", "/bin/bash", "-c", 'echo "result" > /output/out.txt',
        ],
        { stdout: "pipe", stderr: "pipe" },
      );
      const exitCode = await proc.exited;
      expect(exitCode).toBe(0);
      expect(existsSync(join(scratchDir, "out.txt"))).toBe(true);
      expect(readFileSync(join(scratchDir, "out.txt"), "utf-8").trim()).toBe("result");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("CWD mounted read-only at /workspace", async () => {
    const tmpDir = `/tmp/sandbox-test-workspace-${Date.now()}`;
    mkdirSync(tmpDir, { recursive: true });
    writeFileSync(join(tmpDir, "project.txt"), "project-data");

    try {
      // Verify readable
      const proc = Bun.spawn(
        [
          "bwrap", ...baseArgs,
          "--ro-bind", tmpDir, "/workspace",
          "--chdir", "/workspace",
          "--", "/bin/bash", "-c", "cat project.txt",
        ],
        { stdout: "pipe", stderr: "pipe" },
      );
      const stdout = await new Response(proc.stdout).text();
      const exitCode = await proc.exited;
      expect(stdout.trim()).toBe("project-data");
      expect(exitCode).toBe(0);

      // Verify read-only: writing should fail
      const proc2 = Bun.spawn(
        [
          "bwrap", ...baseArgs,
          "--ro-bind", tmpDir, "/workspace",
          "--chdir", "/workspace",
          "--", "/bin/bash", "-c", "echo test > /workspace/new.txt 2>&1; echo $?",
        ],
        { stdout: "pipe", stderr: "pipe" },
      );
      const stdout2 = await new Response(proc2.stdout).text();
      await proc2.exited;
      // The exit code echoed by bash should not be 0 — write failed
      expect(stdout2.trim()).not.toBe("0");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("sensitive files masked in CWD mount", async () => {
    const tmpDir = `/tmp/sandbox-test-mask-${Date.now()}`;
    mkdirSync(tmpDir, { recursive: true });
    writeFileSync(join(tmpDir, ".env"), "SECRET=123");
    writeFileSync(join(tmpDir, "normal.txt"), "visible");

    try {
      const proc = Bun.spawn(
        [
          "bwrap", ...baseArgs,
          "--ro-bind", tmpDir, "/workspace",
          "--ro-bind", "/dev/null", "/workspace/.env",
          "--chdir", "/workspace",
          "--", "/bin/bash", "-c", 'cat normal.txt; echo "---"; cat .env 2>&1',
        ],
        { stdout: "pipe", stderr: "pipe" },
      );
      const stdout = await new Response(proc.stdout).text();
      await proc.exited;
      expect(stdout).toContain("visible");
      expect(stdout).not.toContain("SECRET");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("timeout kills long-running process", async () => {
    const start = Date.now();
    const proc = Bun.spawn(
      ["bwrap", ...baseArgs, "--", "/bin/bash", "-c", "sleep 999"],
      { stdout: "pipe", stderr: "pipe" },
    );

    // Kill after 2 seconds
    const killTimer = setTimeout(() => {
      try {
        proc.kill();
      } catch {
        // already dead
      }
    }, 2000);

    const exitCode = await proc.exited;
    clearTimeout(killTimer);

    const elapsed = Date.now() - start;
    expect(elapsed).toBeLessThan(5000); // killed well before 999s
    expect(exitCode).not.toBe(0);
  });

  it("bun executes javascript inside sandbox", async () => {
    const bunPath = Bun.spawnSync(["which", "bun"]).stdout.toString().trim();
    const bunDir = dirname(dirname(bunPath)); // ~/.bun/bin/bun -> ~/.bun

    const proc = Bun.spawn(
      [
        "bwrap", ...baseArgs,
        "--ro-bind", bunDir, bunDir,
        "--", bunPath, "-e", "console.log('bun-ok')",
      ],
      { stdout: "pipe", stderr: "pipe" },
    );
    const stdout = await new Response(proc.stdout).text();
    const exitCode = await proc.exited;
    expect(stdout.trim()).toBe("bun-ok");
    expect(exitCode).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// validateInputPaths — symlink escape detection
// ---------------------------------------------------------------------------

describe("validateInputPaths symlink escape", () => {
  it("rejects symlink that escapes allowed directory", () => {
    const linkPath = `/tmp/sandbox-test-link-${Date.now()}`;
    symlinkSync("/etc/hostname", linkPath);

    try {
      const result = validateInputPaths([linkPath], ["/tmp"]);
      expect(result.invalid.length).toBe(1);
      expect(result.invalid[0].reason).toContain("outside allowed");
    } finally {
      rmSync(linkPath);
    }
  });

  it("accepts path within allowed directory", () => {
    const tmpDir = `/tmp/sandbox-test-valid-${Date.now()}`;
    mkdirSync(tmpDir, { recursive: true });
    const filePath = join(tmpDir, "data.txt");
    writeFileSync(filePath, "test");

    try {
      const result = validateInputPaths([filePath], ["/tmp"]);
      expect(result.valid).toContain(filePath);
      expect(result.invalid.length).toBe(0);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("rejects non-existent path", () => {
    const result = validateInputPaths(["/tmp/does-not-exist-at-all"], ["/tmp"]);
    expect(result.invalid.length).toBe(1);
    expect(result.invalid[0].reason).toContain("does not exist");
  });

  it("rejects empty or invalid path", () => {
    const result = validateInputPaths(["", null as unknown as string], ["/tmp"]);
    expect(result.invalid.length).toBe(2);
    for (const entry of result.invalid) {
      expect(entry.reason).toContain("empty or invalid");
    }
  });
});
