/**
 * Unit tests for the exec_profile bwrap argument builder.
 *
 * Pure tests — no bwrap process is spawned here. Integration tests that
 * actually launch bwrap live in __tests__/services/tools/runAsUserSandboxed.test.ts.
 */
import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { mkdirSync, writeFileSync, rmSync } from "fs";
import { join } from "path";
import {
  buildExecBwrapArgs,
  buildSystemdRunPrefix,
  buildSystemdRunPrefixExec,
  EXEC_PROFILE_DEFAULTS,
  EXEC_HOME_ALLOWLIST,
  getProbeState,
} from "../../config/sandboxPolicy.js";

const TMP_ROOT = "/tmp/bonobo-exec-profile-tests";

beforeEach(() => {
  rmSync(TMP_ROOT, { recursive: true, force: true });
  mkdirSync(TMP_ROOT, { recursive: true });
});

afterEach(() => {
  rmSync(TMP_ROOT, { recursive: true, force: true });
});

// Helper — find the index of a flag matched by its value position.
// e.g. findBindIndex(args, "--ro-bind", "/dev/null", "/path/to/.env")
function findBindIndex(args: string[], flag: string, src: string, dst: string): number {
  for (let i = 0; i < args.length - 2; i++) {
    if (args[i] === flag && args[i + 1] === src && args[i + 2] === dst) return i;
  }
  return -1;
}

describe("buildExecBwrapArgs — basic structure", () => {
  it("includes core read-only system mounts", () => {
    const args = buildExecBwrapArgs({ cwd: TMP_ROOT, home: TMP_ROOT });
    expect(findBindIndex(args, "--ro-bind", "/usr", "/usr")).toBeGreaterThanOrEqual(0);
    expect(findBindIndex(args, "--ro-bind", "/lib", "/lib")).toBeGreaterThanOrEqual(0);
    expect(findBindIndex(args, "--ro-bind", "/etc", "/etc")).toBeGreaterThanOrEqual(0);
  });

  it("rw-binds the cwd at its real path", () => {
    const args = buildExecBwrapArgs({ cwd: TMP_ROOT, home: "/some/other/home" });
    expect(findBindIndex(args, "--bind", TMP_ROOT, TMP_ROOT)).toBeGreaterThanOrEqual(0);
  });

  it("emits a tmpfs $HOME when home is set", () => {
    const args = buildExecBwrapArgs({ cwd: TMP_ROOT, home: "/home/test" });
    const tmpfsIdx = args.findIndex((a, i) => a === "--tmpfs" && args[i + 1] === "/home/test");
    expect(tmpfsIdx).toBeGreaterThanOrEqual(0);
  });

  it("omits the tmpfs HOME when home is empty", () => {
    const args = buildExecBwrapArgs({ cwd: TMP_ROOT, home: "" });
    const tmpfsIdx = args.findIndex((a, i) => a === "--tmpfs" && args[i + 1] !== "/tmp");
    expect(tmpfsIdx).toBe(-1);
  });

  it("always includes --proc /proc, --dev /dev, --tmpfs /tmp", () => {
    const args = buildExecBwrapArgs({ cwd: TMP_ROOT, home: "/home/x" });
    const procIdx = args.findIndex((a, i) => a === "--proc" && args[i + 1] === "/proc");
    const devIdx = args.findIndex((a, i) => a === "--dev" && args[i + 1] === "/dev");
    const tmpIdx = args.findIndex((a, i) => a === "--tmpfs" && args[i + 1] === "/tmp");
    expect(procIdx).toBeGreaterThanOrEqual(0);
    expect(devIdx).toBeGreaterThanOrEqual(0);
    expect(tmpIdx).toBeGreaterThanOrEqual(0);
  });

  it("chdirs to the cwd", () => {
    const args = buildExecBwrapArgs({ cwd: TMP_ROOT, home: "/home/x" });
    const chdirIdx = args.findIndex((a, i) => a === "--chdir" && args[i + 1] === TMP_ROOT);
    expect(chdirIdx).toBeGreaterThanOrEqual(0);
  });

  it("includes isolation flags", () => {
    const args = buildExecBwrapArgs({ cwd: TMP_ROOT, home: "/home/x" });
    expect(args).toContain("--unshare-user");
    expect(args).toContain("--unshare-pid");
    expect(args).toContain("--unshare-ipc");
    expect(args).toContain("--unshare-uts");
    expect(args).toContain("--die-with-parent");
    expect(args).toContain("--new-session");
    const capDropIdx = args.findIndex((a, i) => a === "--cap-drop" && args[i + 1] === "ALL");
    expect(capDropIdx).toBeGreaterThanOrEqual(0);
  });
});

describe("buildExecBwrapArgs — network policy", () => {
  it("network defaults to ON (no --unshare-net)", () => {
    const args = buildExecBwrapArgs({ cwd: TMP_ROOT, home: "/home/x" });
    expect(args).not.toContain("--unshare-net");
  });

  it("explicit network: true does not unshare net", () => {
    const args = buildExecBwrapArgs({ cwd: TMP_ROOT, home: "/home/x", network: true });
    expect(args).not.toContain("--unshare-net");
  });

  it("network: false unshares the network namespace", () => {
    const args = buildExecBwrapArgs({ cwd: TMP_ROOT, home: "/home/x", network: false });
    expect(args).toContain("--unshare-net");
  });
});

describe("buildExecBwrapArgs — HOME allowlist mounts", () => {
  it("ro-binds .gitconfig when present in fake HOME", () => {
    const home = join(TMP_ROOT, "home");
    mkdirSync(home, { recursive: true });
    writeFileSync(join(home, ".gitconfig"), "[user]\n  email = test@example.com\n");

    const args = buildExecBwrapArgs({ cwd: TMP_ROOT, home });
    const idx = findBindIndex(args, "--ro-bind", join(home, ".gitconfig"), join(home, ".gitconfig"));
    expect(idx).toBeGreaterThanOrEqual(0);
  });

  it("does not ro-bind .gitconfig when absent", () => {
    const home = join(TMP_ROOT, "home");
    mkdirSync(home, { recursive: true });
    // no .gitconfig

    const args = buildExecBwrapArgs({ cwd: TMP_ROOT, home });
    const idx = findBindIndex(args, "--ro-bind", join(home, ".gitconfig"), join(home, ".gitconfig"));
    expect(idx).toBe(-1);
  });

  it("does NOT mount disallowed home paths even when present", () => {
    const home = join(TMP_ROOT, "home");
    mkdirSync(join(home, ".ssh"), { recursive: true });
    writeFileSync(join(home, ".ssh", "id_ed25519"), "PRIVATE KEY");

    const args = buildExecBwrapArgs({ cwd: TMP_ROOT, home });
    // .ssh should not appear as either --ro-bind or --bind
    const sshAppears = args.some((a) => a.includes(".ssh"));
    expect(sshAppears).toBe(false);
  });

  it("only mounts items in EXEC_HOME_ALLOWLIST", () => {
    const home = join(TMP_ROOT, "home");
    mkdirSync(home, { recursive: true });
    // Create one file from each allowlist entry plus a few that should NOT mount
    writeFileSync(join(home, ".gitconfig"), "x");
    mkdirSync(join(home, ".bun"), { recursive: true });
    mkdirSync(join(home, ".aws"), { recursive: true });
    mkdirSync(join(home, ".npmrc"), { recursive: true });

    const args = buildExecBwrapArgs({ cwd: TMP_ROOT, home });

    // allowlisted appear
    expect(findBindIndex(args, "--ro-bind", join(home, ".gitconfig"), join(home, ".gitconfig"))).toBeGreaterThanOrEqual(0);
    expect(findBindIndex(args, "--ro-bind", join(home, ".bun"), join(home, ".bun"))).toBeGreaterThanOrEqual(0);

    // not-allowlisted absent
    expect(args.some((a) => a.endsWith("/.aws"))).toBe(false);
    expect(args.some((a) => a.endsWith("/.npmrc"))).toBe(false);
  });

  it("EXEC_HOME_ALLOWLIST contains exactly the documented three entries", () => {
    expect([...EXEC_HOME_ALLOWLIST]).toEqual([".gitconfig", ".bun", ".config/bun"]);
  });
});

describe("buildExecBwrapArgs — in-cwd sensitive masks", () => {
  it("masks .env when present in cwd", () => {
    writeFileSync(join(TMP_ROOT, ".env"), "SECRET=hi");
    const args = buildExecBwrapArgs({ cwd: TMP_ROOT, home: "/home/x" });
    const idx = findBindIndex(args, "--ro-bind", "/dev/null", join(TMP_ROOT, ".env"));
    expect(idx).toBeGreaterThanOrEqual(0);
  });

  it("masks .auth-token when present in cwd", () => {
    writeFileSync(join(TMP_ROOT, ".auth-token"), "deadbeef");
    const args = buildExecBwrapArgs({ cwd: TMP_ROOT, home: "/home/x" });
    const idx = findBindIndex(args, "--ro-bind", "/dev/null", join(TMP_ROOT, ".auth-token"));
    expect(idx).toBeGreaterThanOrEqual(0);
  });

  it("does not emit mask for absent sensitive files", () => {
    const args = buildExecBwrapArgs({ cwd: TMP_ROOT, home: "/home/x" });
    const idx = findBindIndex(args, "--ro-bind", "/dev/null", join(TMP_ROOT, ".env"));
    expect(idx).toBe(-1);
  });
});

describe("buildExecBwrapArgs — load-bearing mount ordering", () => {
  it("cwd bind appears AFTER tmpfs HOME (so cwd inside HOME survives the tmpfs)", () => {
    const home = TMP_ROOT;
    const cwd = join(TMP_ROOT, "project");
    mkdirSync(cwd, { recursive: true });

    const args = buildExecBwrapArgs({ cwd, home });
    const tmpfsHomeIdx = args.findIndex((a, i) => a === "--tmpfs" && args[i + 1] === home);
    const cwdBindIdx = findBindIndex(args, "--bind", cwd, cwd);

    expect(tmpfsHomeIdx).toBeGreaterThanOrEqual(0);
    expect(cwdBindIdx).toBeGreaterThanOrEqual(0);
    expect(cwdBindIdx).toBeGreaterThan(tmpfsHomeIdx);
  });

  it("in-cwd sensitive mask appears AFTER cwd bind", () => {
    writeFileSync(join(TMP_ROOT, ".env"), "x");
    const args = buildExecBwrapArgs({ cwd: TMP_ROOT, home: "/home/x" });
    const cwdBindIdx = findBindIndex(args, "--bind", TMP_ROOT, TMP_ROOT);
    const maskIdx = findBindIndex(args, "--ro-bind", "/dev/null", join(TMP_ROOT, ".env"));

    expect(cwdBindIdx).toBeGreaterThanOrEqual(0);
    expect(maskIdx).toBeGreaterThanOrEqual(0);
    expect(maskIdx).toBeGreaterThan(cwdBindIdx);
  });

  it("home allowlist mount appears AFTER tmpfs HOME (so .gitconfig survives the tmpfs)", () => {
    const home = TMP_ROOT;
    writeFileSync(join(home, ".gitconfig"), "x");
    const args = buildExecBwrapArgs({ cwd: TMP_ROOT, home });
    const tmpfsIdx = args.findIndex((a, i) => a === "--tmpfs" && args[i + 1] === home);
    const allowlistIdx = findBindIndex(args, "--ro-bind", join(home, ".gitconfig"), join(home, ".gitconfig"));

    expect(tmpfsIdx).toBeGreaterThanOrEqual(0);
    expect(allowlistIdx).toBeGreaterThanOrEqual(0);
    expect(allowlistIdx).toBeGreaterThan(tmpfsIdx);
  });
});

describe("buildExecBwrapArgs — edge cases on cwd location", () => {
  it("cwd outside HOME: still rw-binds cwd, tmpfs HOME applies normally", () => {
    const home = join(TMP_ROOT, "home");
    const cwd = join(TMP_ROOT, "outside");
    mkdirSync(home, { recursive: true });
    mkdirSync(cwd, { recursive: true });

    const args = buildExecBwrapArgs({ cwd, home });
    const tmpfsHomeIdx = args.findIndex((a, i) => a === "--tmpfs" && args[i + 1] === home);
    const cwdBindIdx = findBindIndex(args, "--bind", cwd, cwd);

    expect(tmpfsHomeIdx).toBeGreaterThanOrEqual(0);
    expect(cwdBindIdx).toBeGreaterThanOrEqual(0);
  });

  it("cwd equals HOME: both work; cwd bind wins because it comes later", () => {
    const home = join(TMP_ROOT, "homeq");
    mkdirSync(home, { recursive: true });
    const args = buildExecBwrapArgs({ cwd: home, home });
    const tmpfsIdx = args.findIndex((a, i) => a === "--tmpfs" && args[i + 1] === home);
    const cwdBindIdx = findBindIndex(args, "--bind", home, home);

    expect(tmpfsIdx).toBeGreaterThanOrEqual(0);
    expect(cwdBindIdx).toBeGreaterThanOrEqual(0);
    expect(cwdBindIdx).toBeGreaterThan(tmpfsIdx);
  });
});

describe("buildSystemdRunPrefixExec", () => {
  it("returns empty array when systemd-run is not available (probe pre-set)", () => {
    // The probe is cached at startup; in a unit-test context we don't
    // re-probe. Either it returned [] (ok), or it returned the prefix.
    // We test the structure of the returned array if non-empty.
    const args = buildSystemdRunPrefixExec();
    if (args.length === 0) {
      expect(args).toEqual([]);
    } else {
      expect(args[0]).toBe("systemd-run");
      expect(args).toContain("--scope");
      expect(args).toContain("--quiet");
      // -p MemoryHigh, -p CPUQuota, -p TasksMax — three -p pairs total
      const memoryHigh = args.find((a) => a.startsWith("MemoryHigh="));
      const cpuQuota = args.find((a) => a.startsWith("CPUQuota="));
      const tasksMax = args.find((a) => a.startsWith("TasksMax="));
      expect(memoryHigh).toBe(`MemoryHigh=${EXEC_PROFILE_DEFAULTS.memoryHighMb}M`);
      expect(cpuQuota).toBe(`CPUQuota=${EXEC_PROFILE_DEFAULTS.cpuQuotaPct}%`);
      expect(tasksMax).toBe(`TasksMax=${EXEC_PROFILE_DEFAULTS.tasksMax}`);
    }
  });

  it("honours overridden limits when systemd-run is available", () => {
    const args = buildSystemdRunPrefixExec({ memoryHighMb: 512, cpuQuotaPct: 100, tasksMax: 64 });
    if (args.length === 0) return; // skip when systemd-run absent
    expect(args).toContain("MemoryHigh=512M");
    expect(args).toContain("CPUQuota=100%");
    expect(args).toContain("TasksMax=64");
  });
});

describe("EXEC_PROFILE_DEFAULTS", () => {
  it("has documented values (1024 MiB MemoryHigh, 200% CPU, 256 TasksMax)", () => {
    expect(EXEC_PROFILE_DEFAULTS.memoryHighMb).toBe(1024);
    expect(EXEC_PROFILE_DEFAULTS.cpuQuotaPct).toBe(200);
    expect(EXEC_PROFILE_DEFAULTS.tasksMax).toBe(256);
  });
});

describe("buildSystemdRunPrefix (run_code MemoryMax)", () => {
  it("returns empty array when systemd-run is unavailable", () => {
    const args = buildSystemdRunPrefix(256);
    if (args.length === 0) {
      expect(args).toEqual([]);
    } else {
      expect(args[0]).toBe("systemd-run");
      expect(args).toContain("--scope");
      expect(args).toContain("--quiet");
      expect(args).toContain(`MemoryMax=256M`);
    }
  });

  it("emits MemoryMax in MiB suffix when systemd-run is available", () => {
    const args = buildSystemdRunPrefix(512);
    if (args.length === 0) return; // skip when unavailable
    expect(args).toContain("MemoryMax=512M");
    // Must NOT emit exec_profile-specific knobs
    expect(args.some((a) => a.startsWith("MemoryHigh="))).toBe(false);
    expect(args.some((a) => a.startsWith("CPUQuota="))).toBe(false);
    expect(args.some((a) => a.startsWith("TasksMax="))).toBe(false);
  });
});

describe("getProbeState", () => {
  it("returns the bwrap/systemdRun/userMode triple", () => {
    const state = getProbeState();
    // After tests have run, probe state may be unset (null) or set —
    // contract is just the shape, not the values.
    expect(state).toHaveProperty("bwrap");
    expect(state).toHaveProperty("systemdRun");
    expect(state).toHaveProperty("systemdRunUserMode");
  });

  it("getProbeState().systemdRun being false implies buildSystemdRunPrefix returns []", () => {
    const state = getProbeState();
    if (state.systemdRun === false || state.systemdRunUserMode === false) {
      expect(buildSystemdRunPrefix(128)).toEqual([]);
      expect(buildSystemdRunPrefixExec()).toEqual([]);
    }
  });
});
