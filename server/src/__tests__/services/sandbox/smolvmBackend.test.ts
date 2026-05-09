/**
 * Tests for SmolVmBackend.
 *
 * Pure tests (always run): buildSmolvmArgs argv shape, stripSmolvmStdoutPrefix,
 * uniqueBasenames, stageForSmolvm directory layout.
 *
 * Probe-gated tests (skip when smolvm is not available): real microVM execution
 * across all 4 languages, mount semantics, timeout, exit-code propagation,
 * default-no-network. Probe is awaited at module load so skipIf has the right
 * value at test-definition time.
 */

import { describe, it, expect } from "bun:test";
import { mkdirSync, writeFileSync, rmSync, existsSync, readFileSync } from "fs";
import { join } from "path";
import {
  buildSmolvmArgs,
  stripSmolvmStdoutPrefix,
  uniqueBasenames,
  stageForSmolvm,
  SmolVmBackend,
} from "../../../services/sandbox/smolvmBackend.js";
import type { StagedLayout } from "../../../services/sandbox/smolvmBackend.js";
import { LANGUAGE_IMAGES } from "../../../services/sandbox/sandboxImages.js";
import { probeSmolvm } from "../../../services/sandbox/probe.js";

// Probe at module load so skipIf has the right value when tests are defined.
//
// Two-stage gate:
//   1. probeSmolvm() — binary on PATH + agent-rootfs present
//   2. Runtime smoke (`alpine + true`) — confirms the smolvm machine can
//      actually execute. The host's smolvm install can be present yet
//      runtime-broken (e.g. internal overlay full → "No space left on device"
//      from the in-VM agent). The dispatcher handles this transparently at
//      runtime via SandboxSetupError → bwrap fallback, but tests need a
//      stricter gate so we don't surface env breakage as red assertions.
//
// Set SMOLVM_TEST_SKIP_RUNTIME_PROBE=1 to skip stage 2 (advanced/CI only).
const smolvmInstalled = await probeSmolvm();

async function smokeProbeSmolvm(): Promise<boolean> {
  if (process.env.SMOLVM_TEST_SKIP_RUNTIME_PROBE === "1") return true;
  try {
    const proc = Bun.spawn(
      ["smolvm", "machine", "run", "--image", "alpine", "--mem", "64", "--timeout", "10000ms", "--", "true"],
      { stdout: "pipe", stderr: "pipe" },
    );
    const [exitCode, stderr] = await Promise.all([
      proc.exited,
      new Response(proc.stderr).text(),
    ]);
    if (exitCode !== 0) return false;
    // smolvm can exit 0 while the in-VM agent reports a setup failure on stderr.
    if (stderr.includes("agent operation failed") || stderr.includes("No space left on device")) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

const smolvmAvailable = smolvmInstalled ? await smokeProbeSmolvm() : false;
if (!smolvmAvailable) {
  const reason = smolvmInstalled ? "runtime smoke probe failed" : "binary or rootfs missing";
  console.log(`[smolvmBackend.test] smolvm unavailable (${reason}) — execution tests will skip`);
}

// ---------------------------------------------------------------------------
// uniqueBasenames
// ---------------------------------------------------------------------------

describe("uniqueBasenames", () => {
  it("preserves unique basenames as-is", () => {
    const out = uniqueBasenames(["/a/foo.txt", "/b/bar.txt"]);
    expect(out).toEqual([
      { host: "/a/foo.txt", guestName: "foo.txt" },
      { host: "/b/bar.txt", guestName: "bar.txt" },
    ]);
  });

  it("disambiguates duplicates with _2, _3 suffix", () => {
    const out = uniqueBasenames(["/a/data.txt", "/b/data.txt", "/c/data.txt"]);
    expect(out.map((x) => x.guestName)).toEqual(["data.txt", "data_2.txt", "data_3.txt"]);
  });

  it("handles basenames without extensions", () => {
    const out = uniqueBasenames(["/a/README", "/b/README"]);
    expect(out.map((x) => x.guestName)).toEqual(["README", "README_2"]);
  });
});

// ---------------------------------------------------------------------------
// stageForSmolvm — directory layout
// ---------------------------------------------------------------------------

describe("stageForSmolvm", () => {
  function makeScript(name: string, body: string): string {
    const dir = `/tmp/stage-test-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    mkdirSync(dir, { recursive: true });
    const path = join(dir, name);
    writeFileSync(path, body);
    return path;
  }

  it("stages script into $stage/sandbox/<filename>", () => {
    const scriptPath = makeScript("script.py", "print('hi')\n");
    const layout = stageForSmolvm({ scriptPath, inputs: [] });
    try {
      expect(layout.scriptFileName).toBe("script.py");
      expect(existsSync(join(layout.sandboxDir, "script.py"))).toBe(true);
      expect(readFileSync(join(layout.sandboxDir, "script.py"), "utf-8")).toBe("print('hi')\n");
      expect(layout.inputDir).toBeNull();
    } finally {
      rmSync(layout.stageDir, { recursive: true, force: true });
    }
  });

  it("stages inputs into $stage/input/<basename>, deduped", () => {
    const scriptPath = makeScript("s.sh", "echo");
    const i1 = makeScript("data.txt", "one");
    const i2 = makeScript("data.txt", "two");
    const layout = stageForSmolvm({ scriptPath, inputs: [i1, i2] });
    try {
      expect(layout.inputDir).not.toBeNull();
      expect(existsSync(join(layout.inputDir!, "data.txt"))).toBe(true);
      expect(existsSync(join(layout.inputDir!, "data_2.txt"))).toBe(true);
      expect(readFileSync(join(layout.inputDir!, "data.txt"), "utf-8")).toBe("one");
      expect(readFileSync(join(layout.inputDir!, "data_2.txt"), "utf-8")).toBe("two");
    } finally {
      rmSync(layout.stageDir, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// buildSmolvmArgs — argv shape
// ---------------------------------------------------------------------------

describe("buildSmolvmArgs", () => {
  const baseOpts = {
    language: "python" as const,
    scriptPath: "/tmp/whatever.py",
    scratchDir: "/tmp/scratch",
    inputs: [],
    cwd: "/home/user/project",
    memoryLimitMb: 256,
    timeoutMs: 60_000,
  };

  // The pure arg builder takes a synthetic layout — tests don't need to actually stage.
  function fakeLayout(scriptName: string, inputDir: string | null = null): StagedLayout {
    return {
      stageDir: "/tmp/fake-stage",
      sandboxDir: "/tmp/fake-stage/sandbox",
      inputDir,
      scriptFileName: scriptName,
    };
  }

  it("emits machine run with image from LANGUAGE_IMAGES", () => {
    const args = buildSmolvmArgs(baseOpts, fakeLayout("script.py"));
    expect(args[0]).toBe("machine");
    expect(args[1]).toBe("run");
    expect(args[args.indexOf("--image") + 1]).toBe(LANGUAGE_IMAGES.python.image);
  });

  it("passes --mem in MiB", () => {
    const args = buildSmolvmArgs({ ...baseOpts, memoryLimitMb: 512 }, fakeLayout("script.py"));
    expect(args[args.indexOf("--mem") + 1]).toBe("512");
  });

  it("passes --timeout in ms", () => {
    const args = buildSmolvmArgs({ ...baseOpts, timeoutMs: 30_000 }, fakeLayout("script.py"));
    expect(args[args.indexOf("--timeout") + 1]).toBe("30000ms");
  });

  it("mounts the staged sandbox dir ro at /sandbox", () => {
    const args = buildSmolvmArgs(baseOpts, fakeLayout("script.py"));
    expect(args).toContain("/tmp/fake-stage/sandbox:/sandbox:ro");
  });

  it("mounts scratchDir rw at /output", () => {
    const args = buildSmolvmArgs(baseOpts, fakeLayout("script.py"));
    expect(args).toContain("/tmp/scratch:/output");
  });

  it("CWD fallback (no inputDir): ro-mounts cwd at /workspace + chdir", () => {
    const args = buildSmolvmArgs(baseOpts, fakeLayout("script.py", null));
    expect(args).toContain("/home/user/project:/workspace:ro");
    expect(args[args.indexOf("-w") + 1]).toBe("/workspace");
  });

  it("inputs mode: mounts inputDir at /input ro, chdir /sandbox", () => {
    const args = buildSmolvmArgs(baseOpts, fakeLayout("script.py", "/tmp/fake-stage/input"));
    expect(args).toContain("/tmp/fake-stage/input:/input:ro");
    expect(args[args.indexOf("-w") + 1]).toBe("/sandbox");
    expect(args.find((a) => a.includes(":/workspace:"))).toBeUndefined();
  });

  it("bash language uses bash image, script path /sandbox/script.sh", () => {
    const args = buildSmolvmArgs({ ...baseOpts, language: "bash" }, fakeLayout("script.sh"));
    expect(args[args.indexOf("--image") + 1]).toBe(LANGUAGE_IMAGES.bash.image);
    const sepIdx = args.indexOf("--");
    expect(args[args.length - 1]).toBe("/sandbox/script.sh");
    expect(sepIdx).toBeGreaterThan(-1);
  });

  it("typescript and javascript share the bun image", () => {
    const ts = buildSmolvmArgs({ ...baseOpts, language: "typescript" }, fakeLayout("script.ts"));
    const js = buildSmolvmArgs({ ...baseOpts, language: "javascript" }, fakeLayout("script.js"));
    expect(ts[ts.indexOf("--image") + 1]).toBe(js[js.indexOf("--image") + 1]);
    expect(ts[ts.length - 1]).toBe("/sandbox/script.ts");
    expect(js[js.length - 1]).toBe("/sandbox/script.js");
  });

  it("interpreter argv from LANGUAGE_IMAGES appears after the -- separator", () => {
    const args = buildSmolvmArgs(baseOpts, fakeLayout("script.py"));
    const sepIdx = args.indexOf("--");
    expect(args.slice(sepIdx + 1, sepIdx + 1 + LANGUAGE_IMAGES.python.argv.length))
      .toEqual([...LANGUAGE_IMAGES.python.argv]);
  });

  it("does NOT pass --net (default no-network)", () => {
    const args = buildSmolvmArgs(baseOpts, fakeLayout("script.py"));
    expect(args).not.toContain("--net");
  });
});

// ---------------------------------------------------------------------------
// stripSmolvmStdoutPrefix
// ---------------------------------------------------------------------------

describe("stripSmolvmStdoutPrefix", () => {
  it("strips the Starting + Pulling prologue", () => {
    const raw =
      "Starting ephemeral machine...\n" +
      "Pulling image alpine... done.                              \n" +
      "hello from user script\n";
    expect(stripSmolvmStdoutPrefix(raw)).toBe("hello from user script\n");
  });

  it("leaves output unchanged when the prefix is absent", () => {
    const raw = "hello\nworld\n";
    expect(stripSmolvmStdoutPrefix(raw)).toBe(raw);
  });

  it("strips when Pulling had a progress bar preceding done.", () => {
    const raw =
      "Starting ephemeral machine...\n" +
      "Pulling image python:3.12-alpine... [===]Pulling image python:3.12-alpine... done.\n" +
      "actual output\n";
    expect(stripSmolvmStdoutPrefix(raw)).toBe("actual output\n");
  });

  it("preserves subsequent newlines in user output", () => {
    const raw =
      "Starting ephemeral machine...\n" +
      "Pulling image alpine... done.\n" +
      "\n\nuser\n";
    expect(stripSmolvmStdoutPrefix(raw)).toBe("\n\nuser\n");
  });
});

// ---------------------------------------------------------------------------
// Probe-gated execution tests
// ---------------------------------------------------------------------------

const TMP_ROOT = "/tmp/smolvm-backend-test";

function makeTmp(): { script: string; scratch: string; cleanup: () => void } {
  const dir = join(TMP_ROOT, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const scratch = join(dir, "scratch");
  mkdirSync(scratch, { recursive: true });
  return {
    script: join(dir, "script"),
    scratch,
    cleanup: () => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* best-effort */ } },
  };
}

describe("SmolVmBackend (probe-gated)", () => {
  it.skipIf(!smolvmAvailable)("python: prints, exits 0, stdout free of smolvm prologue", async () => {
    const { script, scratch, cleanup } = makeTmp();
    try {
      const scriptPath = `${script}.py`;
      writeFileSync(scriptPath, "print('hi from py', 1 + 1)\n");
      const result = await new SmolVmBackend().execute({
        language: "python", scriptPath, scratchDir: scratch, inputs: [], cwd: "/tmp",
        memoryLimitMb: 128, timeoutMs: 30_000,
      });
      expect(result.exitCode).toBe(0);
      expect(result.timedOut).toBe(false);
      expect(result.stdout).toBe("hi from py 2\n");
      expect(result.stdout).not.toContain("Starting ephemeral machine");
      expect(result.stdout).not.toContain("Pulling image");
    } finally { cleanup(); }
  }, 120_000);

  it.skipIf(!smolvmAvailable)("bash: prints, exits 0", async () => {
    const { script, scratch, cleanup } = makeTmp();
    try {
      const scriptPath = `${script}.sh`;
      writeFileSync(scriptPath, "echo hi from bash\n");
      const result = await new SmolVmBackend().execute({
        language: "bash", scriptPath, scratchDir: scratch, inputs: [], cwd: "/tmp",
        memoryLimitMb: 128, timeoutMs: 30_000,
      });
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toBe("hi from bash\n");
    } finally { cleanup(); }
  }, 120_000);

  it.skipIf(!smolvmAvailable)("javascript: prints, exits 0", async () => {
    const { script, scratch, cleanup } = makeTmp();
    try {
      const scriptPath = `${script}.js`;
      writeFileSync(scriptPath, "console.log('hi from js', 3 + 3);\n");
      const result = await new SmolVmBackend().execute({
        language: "javascript", scriptPath, scratchDir: scratch, inputs: [], cwd: "/tmp",
        memoryLimitMb: 256, timeoutMs: 30_000,
      });
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toBe("hi from js 6\n");
    } finally { cleanup(); }
  }, 120_000);

  it.skipIf(!smolvmAvailable)("typescript: prints, exits 0", async () => {
    const { script, scratch, cleanup } = makeTmp();
    try {
      const scriptPath = `${script}.ts`;
      writeFileSync(scriptPath, "const x: number = 4 + 4; console.log('hi from ts', x);\n");
      const result = await new SmolVmBackend().execute({
        language: "typescript", scriptPath, scratchDir: scratch, inputs: [], cwd: "/tmp",
        memoryLimitMb: 256, timeoutMs: 30_000,
      });
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toBe("hi from ts 8\n");
    } finally { cleanup(); }
  }, 120_000);

  it.skipIf(!smolvmAvailable)("input ro-mount: script can read from /input/<basename>", async () => {
    const { script, scratch, cleanup } = makeTmp();
    try {
      const scriptPath = `${script}.py`;
      writeFileSync(scriptPath, "print(open('/input/data.txt').read().strip())\n");
      const inputDir = join("/tmp", `smolvm-input-${Date.now()}`);
      mkdirSync(inputDir, { recursive: true });
      const inputFile = join(inputDir, "data.txt");
      writeFileSync(inputFile, "mounted-hello");
      try {
        const result = await new SmolVmBackend().execute({
          language: "python", scriptPath, scratchDir: scratch, inputs: [inputFile], cwd: "/tmp",
          memoryLimitMb: 128, timeoutMs: 30_000,
        });
        expect(result.exitCode).toBe(0);
        expect(result.stdout).toBe("mounted-hello\n");
      } finally { rmSync(inputDir, { recursive: true, force: true }); }
    } finally { cleanup(); }
  }, 120_000);

  it.skipIf(!smolvmAvailable)("output rw-mount: script-written files appear in scratchDir", async () => {
    const { script, scratch, cleanup } = makeTmp();
    try {
      const scriptPath = `${script}.py`;
      writeFileSync(scriptPath, "open('/output/out.txt','w').write('created-inside')\n");
      const result = await new SmolVmBackend().execute({
        language: "python", scriptPath, scratchDir: scratch, inputs: [], cwd: "/tmp",
        memoryLimitMb: 128, timeoutMs: 30_000,
      });
      expect(result.exitCode).toBe(0);
      const out = join(scratch, "out.txt");
      expect(existsSync(out)).toBe(true);
      expect(readFileSync(out, "utf-8")).toBe("created-inside");
    } finally { cleanup(); }
  }, 120_000);

  it.skipIf(!smolvmAvailable)("timeout: exit 124 + timedOut=true on long sleep", async () => {
    const { script, scratch, cleanup } = makeTmp();
    try {
      const scriptPath = `${script}.py`;
      writeFileSync(scriptPath, "import time; time.sleep(30)\n");
      const result = await new SmolVmBackend().execute({
        language: "python", scriptPath, scratchDir: scratch, inputs: [], cwd: "/tmp",
        memoryLimitMb: 128, timeoutMs: 2_000,
      });
      expect(result.exitCode).toBe(124);
      expect(result.timedOut).toBe(true);
      expect(result.stderr).toMatch(/container timed out after \d+ms/);
    } finally { cleanup(); }
  }, 60_000);

  it.skipIf(!smolvmAvailable)("exit code propagates: sys.exit(42) → exitCode=42, timedOut=false", async () => {
    const { script, scratch, cleanup } = makeTmp();
    try {
      const scriptPath = `${script}.py`;
      writeFileSync(scriptPath, "import sys; sys.exit(42)\n");
      const result = await new SmolVmBackend().execute({
        language: "python", scriptPath, scratchDir: scratch, inputs: [], cwd: "/tmp",
        memoryLimitMb: 128, timeoutMs: 30_000,
      });
      expect(result.exitCode).toBe(42);
      expect(result.timedOut).toBe(false);
    } finally { cleanup(); }
  }, 120_000);

  it.skipIf(!smolvmAvailable)("no --net: urlopen fails", async () => {
    const { script, scratch, cleanup } = makeTmp();
    try {
      const scriptPath = `${script}.py`;
      writeFileSync(
        scriptPath,
        "import urllib.request\n" +
        "try:\n" +
        "    urllib.request.urlopen('http://example.com', timeout=1)\n" +
        "    print('REACHABLE')\n" +
        "except Exception as e:\n" +
        "    print('BLOCKED')\n",
      );
      const result = await new SmolVmBackend().execute({
        language: "python", scriptPath, scratchDir: scratch, inputs: [], cwd: "/tmp",
        memoryLimitMb: 128, timeoutMs: 30_000,
      });
      expect(result.stdout.trim()).toBe("BLOCKED");
    } finally { cleanup(); }
  }, 120_000);
});
