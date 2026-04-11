import { describe, it, expect } from "bun:test";
import { detectSSHSessions, buildSSHContext } from "../../../services/ssh/sshDetector.js";

describe("detectSSHSessions", () => {
  it("detects ssh user@host pattern", () => {
    const scrollback = "$ ssh admin@server.example.com\nWelcome to Ubuntu";
    const result = detectSSHSessions(scrollback);
    expect(result).not.toBeNull();
    expect(result!.user).toBe("admin");
    expect(result!.host).toBe("server.example.com");
  });

  it("detects shell prompt with user@host", () => {
    const scrollback = "root@webserver:~# ls -la";
    const result = detectSSHSessions(scrollback);
    expect(result).not.toBeNull();
    expect(result!.user).toBe("root");
    expect(result!.host).toBe("webserver");
  });

  it("returns null when no SSH session detected", () => {
    const scrollback = "$ ls\nfile1.txt\nfile2.txt\n$ pwd\n/home/user";
    const result = detectSSHSessions(scrollback);
    expect(result).toBeNull();
  });

  it("returns null when SSH session has ended", () => {
    const scrollback =
      "$ ssh admin@server.com\nWelcome\n$ exit\nConnection to server.com closed.";
    const result = detectSSHSessions(scrollback);
    expect(result).toBeNull();
  });

  it("detects ssh with port", () => {
    const scrollback = "$ ssh user@host.com:2222\nLast login:";
    const result = detectSSHSessions(scrollback);
    expect(result).not.toBeNull();
    expect(result!.port).toBe(2222);
  });

  it("detects most recent session when multiple exist", () => {
    const scrollback =
      "$ ssh old@first.com\nWelcome\nConnection to first.com closed.\n$ ssh new@second.com\nWelcome";
    const result = detectSSHSessions(scrollback);
    expect(result).not.toBeNull();
    expect(result!.user).toBe("new");
    expect(result!.host).toBe("second.com");
  });
});

describe("buildSSHContext", () => {
  it("builds context string with user@host", () => {
    const context = buildSSHContext({
      user: "deploy",
      host: "prod-server",
      detectedAt: new Date(),
    });
    expect(context).toContain("deploy@prod-server");
    expect(context).toContain("Remote Session Detected");
    expect(context).toContain("REMOTE machine");
  });

  it("includes port when specified", () => {
    const context = buildSSHContext({
      user: "admin",
      host: "server",
      port: 2222,
      detectedAt: new Date(),
    });
    expect(context).toContain("admin@server:2222");
  });
});
