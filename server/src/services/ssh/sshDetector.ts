/**
 * SSH Session Detector — detects active SSH sessions by analyzing
 * terminal scrollback for SSH connection patterns.
 *
 * Provides context injection so the LLM knows when the user is
 * operating on a remote machine.
 */

export interface DetectedSSHSession {
  user: string;
  host: string;
  port?: number;
  detectedAt: Date;
}

// Patterns that indicate an SSH session
const SSH_PATTERNS = [
  // ssh user@host output (group 1=user, 2=host, 3=port)
  /\bssh\s+(?:(\w+)@)([\w.-]+)(?::(\d+))?/,
  // Shell prompt with user@host (group 1=user, 2=host)
  /^(\w+)@([\w.-]+)[:\$#]/m,
  // scp/sftp connections (group 1=user, 2=host)
  /(?:scp|sftp)\s+(?:(\w+)@)?([\w.-]+):/,
];

// Patterns that indicate SSH session ended
const SSH_EXIT_PATTERNS = [
  /^Connection to .+ closed/m,
  /^logout$/m,
  /^exit$/m,
  /^Connection reset by peer/m,
];

/**
 * Analyze scrollback text to detect active SSH sessions.
 */
export function detectSSHSessions(
  scrollback: string
): DetectedSSHSession | null {
  // Check for exit patterns first — if the last SSH session ended, return null
  let lastExitIdx = -1;
  for (const pat of SSH_EXIT_PATTERNS) {
    const match = scrollback.match(pat);
    if (match && match.index !== undefined) {
      lastExitIdx = Math.max(lastExitIdx, match.index);
    }
  }

  // Find the most recent SSH connection
  let bestMatch: DetectedSSHSession | null = null;
  let bestIdx = -1;

  for (const pat of SSH_PATTERNS) {
    // Search from the end of the scrollback for the most recent match
    const matches = [...scrollback.matchAll(new RegExp(pat, "gm"))];
    if (matches.length > 0) {
      const lastMatch = matches[matches.length - 1];
      const idx = lastMatch.index ?? 0;

      if (idx > bestIdx && idx > lastExitIdx) {
        bestIdx = idx;
        const groups = lastMatch;
        bestMatch = {
          user: groups[1] ?? "unknown",
          host: groups[2] ?? "unknown",
          port: groups[3] ? parseInt(groups[3]) : undefined,
          detectedAt: new Date(),
        };
      }
    }
  }

  return bestMatch;
}

/**
 * Build context string for system prompt injection when SSH is detected.
 */
export function buildSSHContext(session: DetectedSSHSession): string {
  const parts = [
    `\n## Remote Session Detected`,
    `Connected via SSH to: ${session.user}@${session.host}${session.port ? `:${session.port}` : ""}`,
    `Note: Commands you suggest will run on the REMOTE machine, not locally.`,
    `The user is operating in a remote environment — adjust suggestions accordingly.`,
  ];
  return parts.join("\n");
}
