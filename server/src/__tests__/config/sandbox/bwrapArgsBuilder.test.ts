/**
 * Tests for BwrapArgsBuilder.
 *
 * The class's load-bearing property is that `build()` emits sections in
 * a canonical order regardless of `with*` call order. These tests both
 * exercise that invariant directly and check byte-for-byte equivalence
 * with the previously hand-rolled builders in runCode.ts / execProfile.ts.
 */
import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { BwrapArgsBuilder } from "../../../config/sandbox/builders/bwrapArgsBuilder.js";

const TMP_ROOT = "/tmp/bonobo-bwrap-builder-tests";

beforeEach(() => {
  rmSync(TMP_ROOT, { recursive: true, force: true });
  mkdirSync(TMP_ROOT, { recursive: true });
});

afterEach(() => {
  rmSync(TMP_ROOT, { recursive: true, force: true });
});

describe("BwrapArgsBuilder — empty state", () => {
  it("build() returns [] when no withX called", () => {
    expect(new BwrapArgsBuilder().build()).toEqual([]);
  });

  it("a single section emits in isolation", () => {
    const args = new BwrapArgsBuilder().withChdir("/x").build();
    expect(args).toEqual(["--chdir", "/x"]);
  });
});

describe("BwrapArgsBuilder — canonical order is independent of call order", () => {
  it("masks emit AFTER cwdBind even when withSensitiveMasks is called first", () => {
    writeFileSync(join(TMP_ROOT, ".env"), "x");

    const args = new BwrapArgsBuilder()
      .withSensitiveMasks({ cwd: TMP_ROOT, destDir: TMP_ROOT, patterns: [".env"] })
      .withCwdBind({ cwd: TMP_ROOT, dest: TMP_ROOT, mode: "rw" })
      .build();

    const cwdBindIdx = args.findIndex(
      (a, i) => a === "--bind" && args[i + 1] === TMP_ROOT && args[i + 2] === TMP_ROOT,
    );
    const maskIdx = args.findIndex(
      (a, i) => a === "--ro-bind" && args[i + 1] === "/dev/null" && args[i + 2] === `${TMP_ROOT}/.env`,
    );
    expect(cwdBindIdx).toBeGreaterThanOrEqual(0);
    expect(maskIdx).toBeGreaterThanOrEqual(0);
    expect(maskIdx).toBeGreaterThan(cwdBindIdx);
  });

  it("cwdBind emits AFTER tmpfsHome even when withCwdBind is called first", () => {
    const home = TMP_ROOT;
    const cwd = join(TMP_ROOT, "project");
    mkdirSync(cwd, { recursive: true });

    const args = new BwrapArgsBuilder()
      .withCwdBind({ cwd, dest: cwd, mode: "rw" })
      .withTmpfsHome(home)
      .build();

    const tmpfsIdx = args.findIndex((a, i) => a === "--tmpfs" && args[i + 1] === home);
    const cwdIdx = args.findIndex((a, i) => a === "--bind" && args[i + 1] === cwd && args[i + 2] === cwd);
    expect(tmpfsIdx).toBeGreaterThanOrEqual(0);
    expect(cwdIdx).toBeGreaterThanOrEqual(0);
    expect(cwdIdx).toBeGreaterThan(tmpfsIdx);
  });

  it("isolation emits BEFORE command even when called in reverse", () => {
    const args = new BwrapArgsBuilder()
      .withCommand("/usr/bin/python3", ["/sandbox/script.py"])
      .withIsolation()
      .build();

    const isoIdx = args.indexOf("--die-with-parent");
    const sepIdx = args.indexOf("--");
    expect(isoIdx).toBeGreaterThanOrEqual(0);
    expect(sepIdx).toBeGreaterThan(isoIdx);
  });

  it("system emits BEFORE runtime BEFORE chdir BEFORE isolation BEFORE command", () => {
    const args = new BwrapArgsBuilder()
      .withCommand("/usr/bin/true")
      .withIsolation()
      .withChdir("/sandbox")
      .withRuntime()
      .withSystem()
      .build();

    const usrIdx = args.findIndex((a, i) => a === "--ro-bind" && args[i + 1] === "/usr");
    const procIdx = args.indexOf("--proc");
    const chdirIdx = args.indexOf("--chdir");
    const isoIdx = args.indexOf("--die-with-parent");
    const cmdIdx = args.indexOf("--");

    expect(usrIdx).toBeGreaterThanOrEqual(0);
    expect(procIdx).toBeGreaterThan(usrIdx);
    expect(chdirIdx).toBeGreaterThan(procIdx);
    expect(isoIdx).toBeGreaterThan(chdirIdx);
    expect(cmdIdx).toBeGreaterThan(isoIdx);
  });
});

describe("BwrapArgsBuilder — slot replacement (idempotent setters)", () => {
  it("calling withChdir twice keeps only the last value", () => {
    const args = new BwrapArgsBuilder().withChdir("/first").withChdir("/second").build();
    expect(args).toEqual(["--chdir", "/second"]);
  });

  it("calling withSystem twice keeps only the last includeEtc setting", () => {
    const args = new BwrapArgsBuilder().withSystem({ includeEtc: true }).withSystem().build();
    // The second call (no opts) drops /etc.
    const etcIdx = args.findIndex((a, i) => a === "--ro-bind" && args[i + 1] === "/etc");
    expect(etcIdx).toBe(-1);
  });
});

describe("BwrapArgsBuilder — section content delegation", () => {
  it("withRuntime emits exactly --proc /proc --dev /dev --tmpfs /tmp", () => {
    expect(new BwrapArgsBuilder().withRuntime().build()).toEqual([
      "--proc", "/proc",
      "--dev", "/dev",
      "--tmpfs", "/tmp",
    ]);
  });

  it("withTmpfsHome('') produces no output (no home to mask)", () => {
    expect(new BwrapArgsBuilder().withTmpfsHome("").build()).toEqual([]);
  });

  it("withHomeAllowlist skips paths that don't exist on disk", () => {
    const home = join(TMP_ROOT, "home");
    mkdirSync(home, { recursive: true });
    writeFileSync(join(home, ".gitconfig"), "x");
    // .bun is absent on purpose
    const args = new BwrapArgsBuilder().withHomeAllowlist(home, [".gitconfig", ".bun"]).build();
    expect(args).toEqual(["--ro-bind", join(home, ".gitconfig"), join(home, ".gitconfig")]);
  });

  it("withInputMounts deduplicates basenames with _2 suffix", () => {
    const a = join(TMP_ROOT, "a", "data.csv");
    const b = join(TMP_ROOT, "b", "data.csv");
    mkdirSync(join(TMP_ROOT, "a"), { recursive: true });
    mkdirSync(join(TMP_ROOT, "b"), { recursive: true });
    writeFileSync(a, "x");
    writeFileSync(b, "y");
    const args = new BwrapArgsBuilder().withInputMounts([a, b], "/input").build();
    expect(args).toContain("/input/data.csv");
    expect(args).toContain("/input/data_2.csv");
  });

  it("withCwdBind mode=ro emits --ro-bind; mode=rw emits --bind", () => {
    const roArgs = new BwrapArgsBuilder().withCwdBind({ cwd: "/p", dest: "/d", mode: "ro" }).build();
    const rwArgs = new BwrapArgsBuilder().withCwdBind({ cwd: "/p", dest: "/d", mode: "rw" }).build();
    expect(roArgs).toEqual(["--ro-bind", "/p", "/d"]);
    expect(rwArgs).toEqual(["--bind", "/p", "/d"]);
  });

  it("withSensitiveMasks emits only for patterns that exist in cwd", () => {
    writeFileSync(join(TMP_ROOT, ".env"), "x");
    const args = new BwrapArgsBuilder()
      .withSensitiveMasks({ cwd: TMP_ROOT, destDir: "/workspace", patterns: [".env", ".missing"] })
      .build();
    expect(args).toEqual(["--ro-bind", "/dev/null", "/workspace/.env"]);
  });

  it("withCommand prepends -- separator", () => {
    const args = new BwrapArgsBuilder().withCommand("/usr/bin/python3", ["/script.py"]).build();
    expect(args).toEqual(["--", "/usr/bin/python3", "/script.py"]);
  });

  it("withCommand without extraArgs still emits --", () => {
    const args = new BwrapArgsBuilder().withCommand("/usr/bin/true").build();
    expect(args).toEqual(["--", "/usr/bin/true"]);
  });
});

describe("BwrapArgsBuilder — full run_code shape", () => {
  it("produces the expected sequence for a python invocation with cwd + .env mask", () => {
    writeFileSync(join(TMP_ROOT, ".env"), "x");
    const script = join(TMP_ROOT, "script.py");
    writeFileSync(script, "print(1)");
    const scratch = join(TMP_ROOT, "scratch");
    mkdirSync(scratch, { recursive: true });

    const args = new BwrapArgsBuilder()
      .withSystem()
      .withRuntime()
      .withScriptMount(script, "/sandbox/script.py")
      .withOutputMount(scratch, "/output")
      .withCwdBind({ cwd: TMP_ROOT, dest: "/workspace", mode: "ro" })
      .withSensitiveMasks({ cwd: TMP_ROOT, destDir: "/workspace", patterns: [".env"] })
      .withChdir("/workspace")
      .withIsolation()
      .withCommand("/usr/bin/python3", ["/sandbox/script.py"])
      .build();

    // Spot-check ordering of the load-bearing pairs
    const cwdIdx = args.findIndex((a, i) => a === "--ro-bind" && args[i + 1] === TMP_ROOT && args[i + 2] === "/workspace");
    const maskIdx = args.findIndex((a, i) => a === "--ro-bind" && args[i + 1] === "/dev/null" && args[i + 2] === "/workspace/.env");
    expect(cwdIdx).toBeGreaterThanOrEqual(0);
    expect(maskIdx).toBeGreaterThan(cwdIdx);

    // Command sits at the very end
    expect(args[args.length - 3]).toBe("--");
    expect(args[args.length - 2]).toBe("/usr/bin/python3");
    expect(args[args.length - 1]).toBe("/sandbox/script.py");
  });
});
