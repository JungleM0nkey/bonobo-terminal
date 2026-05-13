import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import SSHConfig from "ssh-config";

/**
 * Resolved SSH host configuration from ~/.ssh/config.
 * Only includes fields relevant to programmatic SSH connections.
 */
export interface ResolvedSSHHost {
  host: string;
  hostname: string;
  port: number;
  user: string;
  identityFile?: string[];
  proxyJump?: string;
  proxyCommand?: string;
  forwardAgent: boolean;
  connectTimeout?: number;
  /** Raw computed values for debugging / display */
  raw: Record<string, string | string[]>;
}

/**
 * SSH config file parser.
 *
 * Wraps the `ssh-config` npm package to parse ~/.ssh/config and resolve
 * host aliases into connection parameters. Supports ProxyJump resolution
 * for multi-hop connections.
 */
class SSHConfigParser {
  private configCache: SSHConfig | null = null;
  private configPath: string;
  private lastReadAt: number = 0;
  /** Cache for 30 seconds to avoid repeated filesystem reads */
  private readonly cacheTtlMs = 30_000;

  constructor(configPath?: string) {
    this.configPath = configPath ?? resolve(
      process.env.HOME ?? "/root",
      ".ssh",
      "config"
    );
  }

  /**
   * Set a custom config path (useful for testing or non-default locations).
   */
  setConfigPath(path: string): void {
    this.configPath = path;
    this.invalidateCache();
  }

  /**
   * Return the absolute path to the SSH config file the parser is reading.
   * Exposed for the settings UI to render the path under the "Known hosts"
   * section header (so the user knows which file is the source of truth).
   */
  getConfigPath(): string {
    return this.configPath;
  }

  /**
   * Invalidate the parsed config cache, forcing a re-read on next access.
   */
  invalidateCache(): void {
    this.configCache = null;
    this.lastReadAt = 0;
  }

  /**
   * Parse and cache the SSH config file.
   * Returns null if the file doesn't exist or is unreadable.
   */
  private async loadConfig(): Promise<SSHConfig | null> {
    const now = Date.now();
    if (this.configCache && now - this.lastReadAt < this.cacheTtlMs) {
      return this.configCache;
    }

    try {
      const content = await readFile(this.configPath, "utf-8");
      this.configCache = SSHConfig.parse(content);
      this.lastReadAt = now;
      return this.configCache;
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "ENOENT" || code === "EACCES") {
        // File doesn't exist or no permission -- not an error
        return null;
      }
      throw err;
    }
  }

  /**
   * Resolve a host alias from ~/.ssh/config into connection parameters.
   *
   * Works like `ssh hostname` -- applies wildcard matching, Host blocks,
   * and Match blocks to produce the effective configuration.
   *
   * @param host - The host alias or hostname to look up
   * @returns Resolved configuration, or null if no config file is present
   */
  async resolve(host: string): Promise<ResolvedSSHHost | null> {
    const config = await this.loadConfig();
    if (!config) return null;

    const computed = config.compute(host);

    return this.buildResolvedHost(host, computed);
  }

  /**
   * List all explicitly-configured Host entries in the config file.
   * Excludes wildcard-only patterns (e.g. `Host *`).
   *
   * Useful for UI autocomplete or listing known hosts.
   */
  async listHosts(): Promise<string[]> {
    const config = await this.loadConfig();
    if (!config) return [];

    const hosts: string[] = [];

    for (const line of config) {
      if ("param" in line && line.param === "Host") {
        // ssh-config returns string for single-pattern hosts,
        // array of {val, separator, quoted} for multi-pattern hosts
        // (e.g. "Host melmbox 192.168.30.50")
        let patterns: string[];
        if (typeof line.value === "string") {
          patterns = line.value.trim().split(/\s+/);
        } else if (Array.isArray(line.value)) {
          patterns = (line.value as Array<{ val: string }>).map((v) => v.val);
        } else {
          continue;
        }
        for (const pattern of patterns) {
          if (pattern !== "*" && !pattern.startsWith("!")) {
            hosts.push(pattern);
          }
        }
      }
    }

    return hosts;
  }

  /**
   * Resolve a ProxyJump chain into an ordered list of hop configurations.
   *
   * Given a host with `ProxyJump = jumpA,jumpB`, returns configs for
   * [jumpA, jumpB, finalHost] in connection order.
   *
   * @param host - The final destination host alias
   * @returns Array of resolved configs in hop order (first element = first hop)
   */
  async resolveJumpChain(host: string): Promise<ResolvedSSHHost[]> {
    const chain: ResolvedSSHHost[] = [];
    const visited = new Set<string>();

    const resolveHop = async (hopHost: string): Promise<void> => {
      if (visited.has(hopHost)) {
        throw new Error(
          `Circular ProxyJump detected: ${hopHost} already in chain [${[...visited].join(" -> ")}]`
        );
      }
      visited.add(hopHost);

      const resolved = await this.resolve(hopHost);
      if (!resolved) {
        // No config entry -- create a minimal config from the hostname
        chain.push({
          host: hopHost,
          hostname: hopHost,
          port: 22,
          user: process.env.USER ?? "root",
          forwardAgent: false,
          raw: {},
        });
        return;
      }

      // If this hop itself has a ProxyJump, resolve that first (recursively)
      if (resolved.proxyJump) {
        const jumps = resolved.proxyJump.split(",").map((j) => j.trim());
        for (const jump of jumps) {
          await resolveHop(jump);
        }
      }

      chain.push(resolved);
    };

    await resolveHop(host);
    return chain;
  }

  /**
   * Build a ResolvedSSHHost from the computed ssh-config values.
   */
  private buildResolvedHost(
    host: string,
    computed: Record<string, string | string[]>
  ): ResolvedSSHHost {
    const getString = (key: string): string | undefined => {
      const val = computed[key];
      if (Array.isArray(val)) return val[0];
      return val ?? undefined;
    };

    const getStringArray = (key: string): string[] | undefined => {
      const val = computed[key];
      if (!val) return undefined;
      return Array.isArray(val) ? val : [val];
    };

    const hostname = getString("Hostname") ?? getString("HostName") ?? host;
    const portStr = getString("Port");
    const port = portStr ? parseInt(portStr, 10) : 22;
    const user =
      getString("User") ?? process.env.USER ?? "root";

    const identityFile = getStringArray("IdentityFile");
    const proxyJump = getString("ProxyJump");
    const proxyCommand = getString("ProxyCommand");
    const forwardAgentStr = getString("ForwardAgent");
    const forwardAgent = forwardAgentStr?.toLowerCase() === "yes";
    const connectTimeoutStr = getString("ConnectTimeout");
    const connectTimeout = connectTimeoutStr
      ? parseInt(connectTimeoutStr, 10)
      : undefined;

    return {
      host,
      hostname,
      port,
      user,
      identityFile,
      proxyJump,
      proxyCommand,
      forwardAgent,
      connectTimeout,
      raw: computed,
    };
  }
}

export const sshConfigParser = new SSHConfigParser();
