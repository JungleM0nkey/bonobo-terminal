/**
 * CLI Tool Layer — system prompt builder.
 *
 * Builds the system prompt section that teaches the LLM agent how to use
 * ocli and mcp2cli for on-demand API/MCP access through exec_command.
 *
 * Extracted from cliToolLayer.ts to separate prompt concerns from
 * profile/source management, caching, and binary detection.
 */
import type { OcliProfile, AccessLevel, Mcp2cliSource } from "./cliToolLayer.js";

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Build the CLI tool layer section for the system prompt.
 * Returns empty string when no profiles or sources are configured.
 *
 * Pure function — receives all data as arguments, no side effects.
 */
export function buildCliSystemPromptSection(
  profiles: OcliProfile[],
  sources: Mcp2cliSource[],
  accessLevels: Record<string, AccessLevel>,
  discoverableCount?: number,
): string {
  if (profiles.length === 0 && sources.length === 0) {
    return "";
  }

  const parts: string[] = [
    "\n## API & MCP Tool Access (CLI Layer)",
    "",
    "You can call external APIs and MCP servers through exec_command using ocli and mcp2cli.",
    "This is more token-efficient than loading tool schemas — discover commands on demand.",
  ];

  if (discoverableCount && discoverableCount > 0) {
    parts.push(
      `Additionally, ${discoverableCount} specialized tools are available on demand via find_tool/call_tool (video generation, downloads, system diagnostics, etc.).`,
    );
  }

  if (profiles.length > 0) {
    parts.push("", "### Available API Profiles (ocli)");
    for (const p of profiles) {
      const auth = p.authType ? ` (${p.authType})` : "";
      const access = accessLevels[p.name] ?? "read-write";
      const accessBadge = access === "read-only" ? " [read-only]" : "";
      parts.push(`- **${p.name}**${auth}${accessBadge} — ${p.apiBaseUrl}`);
    }
  }

  if (sources.length > 0) {
    parts.push("", "### Available MCP Sources (mcp2cli)");
    for (const s of sources) {
      parts.push(`- **${s.name}** — ${s.url} (${s.transport})`);
    }
  }

  if (profiles.length > 0) {
    parts.push(
      "",
      "### How to use ocli",
      "",
      "**Step 1 — Discover commands (REQUIRED before any API call):**",
      'exec_command(command="ocli commands --query \'list repositories\' --limit 5")',
      "",
      "**Step 2 — Read help for the exact command name from Step 1:**",
      'exec_command(command="ocli repos_search --help")',
      "",
      "**Step 3 — Execute using parameter names from --help:**",
      'exec_command(command="ocli repos_search --q test --limit 5")',
      "",
      "**Filter JSON output with --jq (preferred over shell piping):**",
      "exec_command(command=\"ocli repos_search --q test --jq '[.data[].full_name]'\")",
      "",
      "**Limit array results with --head:**",
      'exec_command(command="ocli repos_search --q test --head 5")',
      "",
      "**Combine --jq and --head for token-efficient output:**",
      "exec_command(command=\"ocli repos_search --q test --jq '[.data[] | {name: .full_name, stars: .stars_count}]' --head 10\")",
      "",
      "**Switch profiles:**",
      'exec_command(command="ocli use gitea")',
    );
  }

  if (sources.length > 0) {
    parts.push(
      "",
      "### How to use mcp2cli",
      "",
      "**List available tools (use --search to filter):**",
      'exec_command(command="mcp2cli --mcp <url> --transport <transport> --list")',
      'exec_command(command="mcp2cli --mcp <url> --list --search web")',
      "",
      "**Get tool parameters:**",
      'exec_command(command="mcp2cli --mcp <url> <tool-name> --help")',
      "",
      "**Execute a tool (use --jq/--head for concise output):**",
      'exec_command(command="mcp2cli --mcp <url> <tool-name> --param value --jq \'.results\' --head 5")',
    );
  }

  // Build rules section with dynamic read-only profile guidance
  const readOnlyProfiles = profiles.filter((p) => accessLevels[p.name] === "read-only");
  const hasReadOnlyProfiles = readOnlyProfiles.length > 0;

  parts.push(
    "",
    "### Rules",
    "- **NEVER guess command names.** Always run `ocli commands --query` first. Command names are not predictable (e.g. `repos_search` not `repo_list`).",
    "- **Always run --help before first use of any command.** Parameter names vary per API — do not assume them.",
    "- Use `--limit 5` to keep ocli discovery results concise.",
    "- **Use `--jq` and `--head` to filter output** instead of shell piping. Example: `--jq '[.data[].name]' --head 10`. Do not dump raw API responses to the user.",
    "- **ocli wraps responses in `{\"ok\": true, \"data\": [...]}`.** In --jq expressions, access the array via `.data[]`, not `.[]`.",
    "- If a command fails, read the error message carefully and fix the specific issue. Do not retry the same command or suppress errors with `2>/dev/null`.",
    "- If you already retrieved data in this conversation, use it directly instead of re-fetching.",
  );

  if (hasReadOnlyProfiles) {
    const roNames = readOnlyProfiles.map((p) => `\`${p.name}\``).join(", ");
    parts.push(
      `- **Read-only profiles** (${roNames}): switch to these for read-only lookups — they are auto-approved (no user confirmation needed).`,
      "- For write operations, switch to a read-write profile first.",
    );
  } else {
    parts.push("- For read-only lookups, prefer the read-only profile if available.");
  }

  return parts.join("\n");
}
