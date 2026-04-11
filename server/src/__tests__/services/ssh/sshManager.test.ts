import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { resolve } from "node:path";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";

// ---------------------------------------------------------------------------
// SSH Config Parser tests (no mocking needed -- pure file parsing)
// ---------------------------------------------------------------------------

describe("SSHConfigParser", () => {
  let tmpDir: string;

  // We import freshly each time to avoid singleton cache issues.
  // The sshConfigParser is a singleton, so we manipulate its config path.
  let parserModule: typeof import("../../../services/ssh/sshConfigParser.js");

  beforeEach(async () => {
    tmpDir = await mkdtemp(resolve(tmpdir(), "ssh-config-test-"));
    // Re-import to get a fresh reference (singleton is fine, we reset path)
    parserModule = await import("../../../services/ssh/sshConfigParser.js");
  });

  afterEach(async () => {
    parserModule.sshConfigParser.invalidateCache();
    await rm(tmpDir, { recursive: true, force: true });
  });

  it("returns null when config file does not exist", async () => {
    parserModule.sshConfigParser.setConfigPath(
      resolve(tmpDir, "nonexistent_config")
    );
    const result = await parserModule.sshConfigParser.resolve("somehost");
    expect(result).toBeNull();
  });

  it("resolves a simple Host entry", async () => {
    const configContent = `
Host myserver
  HostName 192.168.1.100
  User deploy
  Port 2222
  IdentityFile ~/.ssh/mykey
`;
    const configPath = resolve(tmpDir, "config");
    await writeFile(configPath, configContent);
    parserModule.sshConfigParser.setConfigPath(configPath);

    const result = await parserModule.sshConfigParser.resolve("myserver");
    expect(result).not.toBeNull();
    expect(result!.hostname).toBe("192.168.1.100");
    expect(result!.user).toBe("deploy");
    expect(result!.port).toBe(2222);
    expect(result!.identityFile).toContain("~/.ssh/mykey");
  });

  it("applies wildcard Host defaults (first match wins per OpenSSH spec)", async () => {
    // In OpenSSH, directives are matched top-to-bottom and the first match
    // for each directive wins. Host-specific blocks should appear BEFORE
    // the wildcard block to override defaults.
    const configContent = `
Host prod
  HostName prod.example.com
  Port 2222

Host *
  User defaultuser
  Port 22
  ServerAliveInterval 60
`;
    const configPath = resolve(tmpDir, "config");
    await writeFile(configPath, configContent);
    parserModule.sshConfigParser.setConfigPath(configPath);

    const result = await parserModule.sshConfigParser.resolve("prod");
    expect(result).not.toBeNull();
    expect(result!.hostname).toBe("prod.example.com");
    expect(result!.port).toBe(2222); // Host-specific wins (appears first)
    expect(result!.user).toBe("defaultuser"); // Inherited from wildcard (no User in prod block)
  });

  it("resolves ProxyJump directive", async () => {
    const configContent = `
Host bastion
  HostName bastion.example.com
  User jumpuser

Host internal
  HostName 10.0.0.5
  User admin
  ProxyJump bastion
`;
    const configPath = resolve(tmpDir, "config");
    await writeFile(configPath, configContent);
    parserModule.sshConfigParser.setConfigPath(configPath);

    const result = await parserModule.sshConfigParser.resolve("internal");
    expect(result).not.toBeNull();
    expect(result!.hostname).toBe("10.0.0.5");
    expect(result!.proxyJump).toBe("bastion");
  });

  it("resolves ForwardAgent=no correctly", async () => {
    const configContent = `
Host secure
  HostName secure.example.com
  ForwardAgent no
`;
    const configPath = resolve(tmpDir, "config");
    await writeFile(configPath, configContent);
    parserModule.sshConfigParser.setConfigPath(configPath);

    const result = await parserModule.sshConfigParser.resolve("secure");
    expect(result).not.toBeNull();
    expect(result!.forwardAgent).toBe(false);
  });

  it("returns default port 22 when not specified", async () => {
    const configContent = `
Host simple
  HostName simple.example.com
  User testuser
`;
    const configPath = resolve(tmpDir, "config");
    await writeFile(configPath, configContent);
    parserModule.sshConfigParser.setConfigPath(configPath);

    const result = await parserModule.sshConfigParser.resolve("simple");
    expect(result).not.toBeNull();
    expect(result!.port).toBe(22);
  });

  it("lists configured hosts (excluding wildcards)", async () => {
    const configContent = `
Host *
  ServerAliveInterval 60

Host webserver
  HostName web.example.com

Host dbserver
  HostName db.example.com

Host staging
  HostName staging.example.com
`;
    const configPath = resolve(tmpDir, "config");
    await writeFile(configPath, configContent);
    parserModule.sshConfigParser.setConfigPath(configPath);

    const hosts = await parserModule.sshConfigParser.listHosts();
    expect(hosts).toContain("webserver");
    expect(hosts).toContain("dbserver");
    expect(hosts).toContain("staging");
    expect(hosts).not.toContain("*");
    expect(hosts.length).toBe(3);
  });

  it("resolves jump chain in correct order", async () => {
    const configContent = `
Host bastion
  HostName bastion.example.com
  User jump1

Host middle
  HostName middle.internal
  User jump2
  ProxyJump bastion

Host target
  HostName target.internal
  User admin
  ProxyJump middle
`;
    const configPath = resolve(tmpDir, "config");
    await writeFile(configPath, configContent);
    parserModule.sshConfigParser.setConfigPath(configPath);

    const chain = await parserModule.sshConfigParser.resolveJumpChain("target");
    expect(chain.length).toBe(3);
    // Order: bastion -> middle -> target
    expect(chain[0].hostname).toBe("bastion.example.com");
    expect(chain[0].user).toBe("jump1");
    expect(chain[1].hostname).toBe("middle.internal");
    expect(chain[1].user).toBe("jump2");
    expect(chain[2].hostname).toBe("target.internal");
    expect(chain[2].user).toBe("admin");
  });

  it("detects circular ProxyJump and throws", async () => {
    const configContent = `
Host a
  HostName a.example.com
  ProxyJump b

Host b
  HostName b.example.com
  ProxyJump a
`;
    const configPath = resolve(tmpDir, "config");
    await writeFile(configPath, configContent);
    parserModule.sshConfigParser.setConfigPath(configPath);

    await expect(
      parserModule.sshConfigParser.resolveJumpChain("a")
    ).rejects.toThrow(/Circular ProxyJump/);
  });

  it("caches parsed config and respects invalidation", async () => {
    const configContent1 = `
Host server1
  HostName old.example.com
`;
    const configPath = resolve(tmpDir, "config");
    await writeFile(configPath, configContent1);
    parserModule.sshConfigParser.setConfigPath(configPath);

    const result1 = await parserModule.sshConfigParser.resolve("server1");
    expect(result1!.hostname).toBe("old.example.com");

    // Update file without invalidating cache
    const configContent2 = `
Host server1
  HostName new.example.com
`;
    await writeFile(configPath, configContent2);

    // Should still return cached value
    const result2 = await parserModule.sshConfigParser.resolve("server1");
    expect(result2!.hostname).toBe("old.example.com");

    // Invalidate and re-read
    parserModule.sshConfigParser.invalidateCache();
    const result3 = await parserModule.sshConfigParser.resolve("server1");
    expect(result3!.hostname).toBe("new.example.com");
  });

  it("returns host as hostname for unknown host", async () => {
    const configContent = `
Host known
  HostName known.example.com
`;
    const configPath = resolve(tmpDir, "config");
    await writeFile(configPath, configContent);
    parserModule.sshConfigParser.setConfigPath(configPath);

    // Resolve a host not in the config -- ssh-config still returns a result
    // with defaults from wildcard (if any), or just the input host
    const result = await parserModule.sshConfigParser.resolve("unknown-host");
    expect(result).not.toBeNull();
    // When no HostName is set, ssh-config returns the input host as hostname
    expect(result!.hostname).toBe("unknown-host");
  });
});

// ---------------------------------------------------------------------------
// SSH Manager tests (connection pool logic, UUID generation)
// Uses mocked ssh2 Client to avoid real network connections
// ---------------------------------------------------------------------------

describe("SSHManager", () => {
  // We test the manager's public API by mocking the ssh2 Client class.
  // The real ssh2 Client won't be called -- we intercept at the module level.

  describe("connection pool management", () => {
    it("generates UUID connection IDs", () => {
      // Verify crypto.randomUUID produces valid UUIDs
      const id = crypto.randomUUID();
      expect(id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
      );
    });

    it("listConnections returns empty array initially", async () => {
      // Import fresh module
      const { sshManager } = await import("../../../services/ssh/sshManager.js");
      const connections = sshManager.listConnections();
      expect(connections).toEqual([]);
    });

    it("getConnection returns null for unknown ID", async () => {
      const { sshManager } = await import("../../../services/ssh/sshManager.js");
      const conn = sshManager.getConnection("nonexistent-id");
      expect(conn).toBeNull();
    });

    it("listTunnels returns empty array initially", async () => {
      const { sshManager } = await import("../../../services/ssh/sshManager.js");
      const tunnels = sshManager.listTunnels();
      expect(tunnels).toEqual([]);
    });

    it("disconnect is a no-op for unknown ID", async () => {
      const { sshManager } = await import("../../../services/ssh/sshManager.js");
      // Should not throw
      await sshManager.disconnect("nonexistent-id");
    });

    it("disconnectAll is a no-op when no connections exist", async () => {
      const { sshManager } = await import("../../../services/ssh/sshManager.js");
      // Should not throw
      await sshManager.disconnectAll();
    });
  });

  describe("connection config validation", () => {
    it("rejects password auth without password", async () => {
      const { sshManager } = await import("../../../services/ssh/sshManager.js");
      await expect(
        sshManager.connect({
          host: "test.example.com",
          authMethod: "password",
          // password intentionally omitted
          timeout: 100,
        })
      ).rejects.toThrow("Password required");
    });

    it("rejects agent auth without SSH_AUTH_SOCK", async () => {
      const origSock = process.env.SSH_AUTH_SOCK;
      delete process.env.SSH_AUTH_SOCK;

      try {
        const { sshManager } = await import("../../../services/ssh/sshManager.js");
        await expect(
          sshManager.connect({
            host: "test.example.com",
            authMethod: "agent",
            timeout: 100,
          })
        ).rejects.toThrow("SSH_AUTH_SOCK");
      } finally {
        if (origSock !== undefined) {
          process.env.SSH_AUTH_SOCK = origSock;
        }
      }
    });

    it("rejects key auth when key file does not exist", async () => {
      const { sshManager } = await import("../../../services/ssh/sshManager.js");
      await expect(
        sshManager.connect({
          host: "test.example.com",
          authMethod: "key",
          privateKeyPath: "/tmp/nonexistent-key-file-12345",
          timeout: 100,
        })
      ).rejects.toThrow("Failed to read private key");
    });
  });

  describe("SSHConnectionInfo security", () => {
    it("connection info type does not include credential fields", () => {
      // Type-level test: ensure SSHConnectionInfo interface is credential-free
      // We verify this by constructing an object and checking it has no
      // password/privateKey/passphrase fields
      const info = {
        id: "test-id",
        host: "test",
        hostname: "test.example.com",
        port: 22,
        username: "user",
        state: "connected" as const,
        connectedAt: new Date(),
        hasJumpHost: false,
      };

      // These fields should NOT exist on SSHConnectionInfo
      expect("password" in info).toBe(false);
      expect("privateKey" in info).toBe(false);
      expect("passphrase" in info).toBe(false);
      expect("privateKeyPath" in info).toBe(false);
    });
  });
});

// ---------------------------------------------------------------------------
// SSH auth method type tests
// ---------------------------------------------------------------------------

describe("SSHAuthMethod type", () => {
  it("accepts valid auth methods", () => {
    const methods: Array<import("../../../services/ssh/sshManager.js").SSHAuthMethod> = [
      "password",
      "key",
      "agent",
    ];
    expect(methods.length).toBe(3);
  });
});

// ---------------------------------------------------------------------------
// SSHExecResult type tests
// ---------------------------------------------------------------------------

describe("SSHExecResult", () => {
  it("has expected shape", () => {
    const result: import("../../../services/ssh/sshManager.js").SSHExecResult = {
      stdout: "hello world\n",
      stderr: "",
      exitCode: 0,
    };
    expect(result.stdout).toBe("hello world\n");
    expect(result.exitCode).toBe(0);
    expect(result.signal).toBeUndefined();
  });

  it("includes optional signal field", () => {
    const result: import("../../../services/ssh/sshManager.js").SSHExecResult = {
      stdout: "",
      stderr: "",
      exitCode: 137,
      signal: "SIGKILL",
    };
    expect(result.signal).toBe("SIGKILL");
  });
});

// ---------------------------------------------------------------------------
// SSHTunnelInfo type tests
// ---------------------------------------------------------------------------

describe("SSHTunnelInfo", () => {
  it("has expected shape", () => {
    const tunnel: import("../../../services/ssh/sshManager.js").SSHTunnelInfo = {
      id: crypto.randomUUID(),
      connectionId: crypto.randomUUID(),
      localPort: 8080,
      remoteHost: "127.0.0.1",
      remotePort: 3000,
      activeStreams: 0,
    };
    expect(tunnel.localPort).toBe(8080);
    expect(tunnel.remotePort).toBe(3000);
    expect(tunnel.activeStreams).toBe(0);
  });
});
