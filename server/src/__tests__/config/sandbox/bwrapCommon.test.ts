/**
 * Unit tests for the shared bwrap helpers in config/sandbox/bwrapCommon.ts.
 *
 * Pure tests — no bwrap process is spawned. The helpers are pure modulo
 * existsSync() for /lib64 detection and sensitive-pattern gating.
 */
import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { existsSync, mkdirSync, writeFileSync, rmSync } from "fs";
import { join } from "path";
import {
  systemReadonlyBinds,
  systemRuntimeMounts,
  sensitiveMaskArgs,
  baseIsolationArgs,
} from "../../../config/sandbox/bwrapCommon.js";

const TMP_ROOT = "/tmp/bonobo-bwrap-common-tests";

beforeEach(() => {
  rmSync(TMP_ROOT, { recursive: true, force: true });
  mkdirSync(TMP_ROOT, { recursive: true });
});

afterEach(() => {
  rmSync(TMP_ROOT, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// systemReadonlyBinds
// ---------------------------------------------------------------------------

describe("systemReadonlyBinds", () => {
  it("emits --ro-bind for /usr and /lib", () => {
    const args = systemReadonlyBinds();
    const usrIdx = args.findIndex((a, i) => a === "--ro-bind" && args[i + 1] === "/usr" && args[i + 2] === "/usr");
    const libIdx = args.findIndex((a, i) => a === "--ro-bind" && args[i + 1] === "/lib" && args[i + 2] === "/lib");
    expect(usrIdx).toBeGreaterThanOrEqual(0);
    expect(libIdx).toBeGreaterThanOrEqual(0);
  });

  it("conditionally emits /lib64 based on host filesystem", () => {
    const args = systemReadonlyBinds();
    const lib64Idx = args.findIndex(
      (a, i) => a === "--ro-bind" && args[i + 1] === "/lib64" && args[i + 2] === "/lib64",
    );
    if (existsSync("/lib64")) {
      expect(lib64Idx).toBeGreaterThanOrEqual(0);
    } else {
      expect(lib64Idx).toBe(-1);
    }
  });

  it("emits the /bin → usr/bin symlink", () => {
    const args = systemReadonlyBinds();
    const symIdx = args.findIndex(
      (a, i) => a === "--symlink" && args[i + 1] === "usr/bin" && args[i + 2] === "/bin",
    );
    expect(symIdx).toBeGreaterThanOrEqual(0);
  });

  it("omits /etc by default", () => {
    const args = systemReadonlyBinds();
    const etcIdx = args.findIndex((a, i) => a === "--ro-bind" && args[i + 1] === "/etc");
    expect(etcIdx).toBe(-1);
  });

  it("emits /etc when includeEtc: true", () => {
    const args = systemReadonlyBinds({ includeEtc: true });
    const etcIdx = args.findIndex(
      (a, i) => a === "--ro-bind" && args[i + 1] === "/etc" && args[i + 2] === "/etc",
    );
    expect(etcIdx).toBeGreaterThanOrEqual(0);
  });

  it("emits /etc BEFORE the /bin symlink (load-bearing ordering)", () => {
    const args = systemReadonlyBinds({ includeEtc: true });
    const etcIdx = args.findIndex((a, i) => a === "--ro-bind" && args[i + 1] === "/etc");
    const symIdx = args.findIndex((a, i) => a === "--symlink" && args[i + 1] === "usr/bin");
    expect(etcIdx).toBeGreaterThanOrEqual(0);
    expect(symIdx).toBeGreaterThan(etcIdx);
  });
});

// ---------------------------------------------------------------------------
// systemRuntimeMounts
// ---------------------------------------------------------------------------

describe("systemRuntimeMounts", () => {
  it("emits exactly --proc /proc --dev /dev --tmpfs /tmp", () => {
    expect(systemRuntimeMounts()).toEqual(["--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp"]);
  });
});

// ---------------------------------------------------------------------------
// sensitiveMaskArgs
// ---------------------------------------------------------------------------

describe("sensitiveMaskArgs", () => {
  it("returns [] when no patterns exist in cwd", () => {
    const args = sensitiveMaskArgs(TMP_ROOT, "/workspace", [".env", ".auth-token"]);
    expect(args).toEqual([]);
  });

  it("masks only patterns that actually exist on disk", () => {
    writeFileSync(join(TMP_ROOT, ".env"), "SECRET=x");
    // .auth-token absent on purpose
    const args = sensitiveMaskArgs(TMP_ROOT, "/workspace", [".env", ".auth-token"]);
    expect(args).toEqual(["--ro-bind", "/dev/null", "/workspace/.env"]);
  });

  it("uses destDir to build the masked target path (run_code chroot)", () => {
    writeFileSync(join(TMP_ROOT, ".env"), "x");
    const args = sensitiveMaskArgs(TMP_ROOT, "/workspace", [".env"]);
    expect(args).toContain("/workspace/.env");
  });

  it("uses destDir to build the masked target path (exec_profile real cwd)", () => {
    writeFileSync(join(TMP_ROOT, ".env"), "x");
    const args = sensitiveMaskArgs(TMP_ROOT, TMP_ROOT, [".env"]);
    expect(args).toContain(`${TMP_ROOT}/.env`);
  });

  it("emits patterns in order; one --ro-bind triple per match", () => {
    writeFileSync(join(TMP_ROOT, ".env"), "x");
    writeFileSync(join(TMP_ROOT, ".auth-token"), "y");
    const args = sensitiveMaskArgs(TMP_ROOT, "/workspace", [".env", ".auth-token"]);
    expect(args).toEqual([
      "--ro-bind", "/dev/null", "/workspace/.env",
      "--ro-bind", "/dev/null", "/workspace/.auth-token",
    ]);
  });

  it("preserves caller-supplied pattern order in the output", () => {
    writeFileSync(join(TMP_ROOT, ".env"), "x");
    writeFileSync(join(TMP_ROOT, ".auth-token"), "y");
    const args = sensitiveMaskArgs(TMP_ROOT, "/workspace", [".auth-token", ".env"]);
    // .auth-token should appear before .env in the output
    const tokenIdx = args.indexOf("/workspace/.auth-token");
    const envIdx = args.indexOf("/workspace/.env");
    expect(tokenIdx).toBeLessThan(envIdx);
  });
});

// ---------------------------------------------------------------------------
// baseIsolationArgs
// ---------------------------------------------------------------------------

describe("baseIsolationArgs", () => {
  it("default has no --unshare-* flags", () => {
    const args = baseIsolationArgs();
    expect(args.some((a) => a.startsWith("--unshare-"))).toBe(false);
  });

  it("always emits --die-with-parent, --new-session, --cap-drop ALL", () => {
    const args = baseIsolationArgs();
    expect(args).toContain("--die-with-parent");
    expect(args).toContain("--new-session");
    const capDropIdx = args.findIndex((a, i) => a === "--cap-drop" && args[i + 1] === "ALL");
    expect(capDropIdx).toBeGreaterThanOrEqual(0);
  });

  it("emits requested unshare flags in array order", () => {
    const args = baseIsolationArgs({ unshare: ["user", "pid", "ipc", "uts"] });
    expect(args).toContain("--unshare-user");
    expect(args).toContain("--unshare-pid");
    expect(args).toContain("--unshare-ipc");
    expect(args).toContain("--unshare-uts");
    expect(args).not.toContain("--unshare-net");
  });

  it("unshare flags appear BEFORE the trio", () => {
    const args = baseIsolationArgs({ unshare: ["user", "net"] });
    const userIdx = args.indexOf("--unshare-user");
    const dieIdx = args.indexOf("--die-with-parent");
    expect(userIdx).toBeGreaterThanOrEqual(0);
    expect(dieIdx).toBeGreaterThan(userIdx);
  });

  it("opt-in --unshare-net", () => {
    const args = baseIsolationArgs({ unshare: ["user", "pid", "ipc", "uts", "net"] });
    expect(args).toContain("--unshare-net");
  });

  it("preserves array order of unshare namespaces", () => {
    const args = baseIsolationArgs({ unshare: ["net", "user"] });
    const netIdx = args.indexOf("--unshare-net");
    const userIdx = args.indexOf("--unshare-user");
    expect(netIdx).toBeLessThan(userIdx);
  });
});
