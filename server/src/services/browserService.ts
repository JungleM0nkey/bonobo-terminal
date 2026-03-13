/**
 * Browser Service — wraps the `agent-browser` CLI tool for web browsing.
 *
 * agent-browser is a CLI tool (installed separately) that automates browser
 * interaction using a snapshot-ref pattern: open URL, take snapshot to get
 * element refs (@e1, @e2...), then interact with those refs.
 *
 * Commands are executed by spawning the CLI: `agent-browser <command>`.
 */

import { getErrorMessage } from "../utils/errorMessage.js";

export interface BrowserResult {
  success: boolean;
  output: string;
  error?: string;
}

class BrowserService {
  private available: boolean | null = null;

  /**
   * Check if agent-browser is installed and accessible on the system PATH.
   * Result is cached after the first call.
   */
  async isAvailable(): Promise<boolean> {
    if (this.available !== null) return this.available;
    try {
      const proc = Bun.spawn(["which", "agent-browser"], {
        stdout: "pipe",
        stderr: "pipe",
      });
      await proc.exited;
      this.available = proc.exitCode === 0;
    } catch {
      this.available = false;
    }
    return this.available;
  }

  /**
   * Reset the cached availability check (useful after install).
   */
  resetAvailability(): void {
    this.available = null;
  }

  /**
   * Execute a sequence of agent-browser commands.
   *
   * Each command string is split on whitespace and passed as arguments to the
   * `agent-browser` CLI. Commands run sequentially; execution stops on the
   * first failure.
   *
   * @param commands - Array of agent-browser command strings
   *   Examples: "open https://example.com", "snapshot -i", "click @e1",
   *             "fill @e2 \"search text\"", "get text @e1"
   * @param timeoutMs - Per-command timeout in milliseconds (default: 30000)
   */
  async executeCommands(
    commands: string[],
    timeoutMs = 30_000,
  ): Promise<BrowserResult> {
    if (!(await this.isAvailable())) {
      return {
        success: false,
        output: "",
        error: "agent-browser is not installed or not in PATH",
      };
    }

    if (commands.length === 0) {
      return {
        success: false,
        output: "",
        error: "No commands provided",
      };
    }

    const results: string[] = [];

    for (const cmd of commands) {
      // Parse command respecting quoted strings
      const parts = parseCommandParts(cmd);
      if (parts.length === 0) {
        return {
          success: false,
          output: results.join("\n"),
          error: `Empty command in sequence`,
        };
      }

      try {
        const proc = Bun.spawn(["agent-browser", ...parts], {
          stdout: "pipe",
          stderr: "pipe",
          timeout: timeoutMs,
        });

        const stdout = await new Response(proc.stdout).text();
        const stderr = await new Response(proc.stderr).text();
        await proc.exited;

        if (proc.exitCode !== 0) {
          return {
            success: false,
            output: results.join("\n---\n"),
            error: stderr.trim() || `Command failed with exit code ${proc.exitCode}: ${cmd}`,
          };
        }

        results.push(stdout.trim());
      } catch (err) {
        const message = getErrorMessage(err);
        return {
          success: false,
          output: results.join("\n---\n"),
          error: `Command threw: ${message} (command: ${cmd})`,
        };
      }
    }

    return { success: true, output: results.join("\n---\n") };
  }
}

/**
 * Parse a command string into parts, respecting double-quoted segments.
 * e.g. 'fill @e2 "search text"' -> ["fill", "@e2", "search text"]
 */
function parseCommandParts(cmd: string): string[] {
  const parts: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];

    if (ch === '"') {
      inQuotes = !inQuotes;
      continue;
    }

    if (ch === " " && !inQuotes) {
      if (current.length > 0) {
        parts.push(current);
        current = "";
      }
      continue;
    }

    current += ch;
  }

  if (current.length > 0) {
    parts.push(current);
  }

  return parts;
}

// Singleton export
export const browserService = new BrowserService();
