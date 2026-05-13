import { describe, test, expect } from "bun:test";
import { buildDevServerBwrap } from "../../../config/sandbox/builders/devServerBwrapBuilder.js";
import { homedir } from "os";

describe("buildDevServerBwrap", () => {
  test("returns args with unshare flags, cap-drop, rw-bound cwd, tmpfs $HOME, seeded caches", () => {
    const args = buildDevServerBwrap({ cwd: "/tmp/proj" });
    expect(args).toContain("--unshare-user");
    expect(args).toContain("--unshare-pid");
    expect(args).toContain("--unshare-ipc");
    expect(args).toContain("--unshare-uts");
    expect(args).toContain("--die-with-parent");
    const capIdx = args.indexOf("--cap-drop");
    expect(args[capIdx + 1]).toBe("ALL");
    const bindIdxs = args.reduce<number[]>((acc, a, i) => (a === "--bind" ? [...acc, i] : acc), []);
    expect(bindIdxs.some(i => args[i + 1] === "/tmp/proj" && args[i + 2] === "/tmp/proj")).toBe(true);
    expect(args).toContain("--tmpfs");
    expect(args).toContain(homedir());
    expect(args[args.indexOf("--chdir") + 1]).toBe("/tmp/proj");
  });

  test("does NOT include --unshare-net (loopback proxy needs network)", () => {
    const args = buildDevServerBwrap({ cwd: "/tmp/p" });
    expect(args).not.toContain("--unshare-net");
  });

  test("seeds ~/.bun, ~/.npm, ~/.cache/pip rw-bound from host", () => {
    const args = buildDevServerBwrap({ cwd: "/tmp/p" });
    const home = homedir();
    const guestExpectations = [`${home}/.bun`, `${home}/.npm`, `${home}/.cache/pip`];
    for (const guestPath of guestExpectations) {
      const idx = args.findIndex((a, i) => a === "--bind" && args[i + 2] === guestPath);
      expect(idx).toBeGreaterThanOrEqual(0);
    }
  });
});
