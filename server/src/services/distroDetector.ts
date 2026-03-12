import { readFileSync } from "fs";
import { platform } from "os";

export type DistroId =
  | "ubuntu"
  | "nixos"
  | "debian"
  | "fedora"
  | "arch"
  | "unraid"
  | "macos"
  | "windows"
  | "linux"
  | "unknown";

let cachedDistro: DistroId | null = null;

/**
 * Detect the local OS distro by reading /etc/os-release.
 * Result is cached after the first call.
 */
export function getLocalDistro(): DistroId {
  if (cachedDistro) return cachedDistro;

  const plat = platform();

  if (plat === "darwin") {
    cachedDistro = "macos";
    return cachedDistro;
  }

  if (plat === "win32") {
    cachedDistro = "windows";
    return cachedDistro;
  }

  if (plat === "linux") {
    try {
      const release = readFileSync("/etc/os-release", "utf-8");
      const idMatch = release.match(/^ID=["']?(\w+)["']?/m);
      if (idMatch) {
        const id = idMatch[1].toLowerCase();
        const mapped = mapDistroId(id);
        if (mapped) {
          cachedDistro = mapped;
          return cachedDistro;
        }
      }
    } catch {
      // /etc/os-release not readable
    }
    cachedDistro = "linux";
    return cachedDistro;
  }

  cachedDistro = "unknown";
  return cachedDistro;
}

/** Map /etc/os-release ID values to our DistroId */
function mapDistroId(id: string): DistroId | null {
  switch (id) {
    case "ubuntu":
      return "ubuntu";
    case "nixos":
      return "nixos";
    case "debian":
      return "debian";
    case "fedora":
      return "fedora";
    case "arch":
    case "archlinux":
    case "endeavouros":
    case "manjaro":
      return "arch";
    case "unraid":
      return "unraid";
    default:
      return null;
  }
}

/** Patterns for detecting distro from terminal output (MOTD, banners, os-release, prompts) */
const DISTRO_TEXT_PATTERNS: [RegExp, DistroId][] = [
  // Explicit distro names in MOTD, banners, or command output
  [/\bnixos\b/i, "nixos"],
  [/\bubuntu\b/i, "ubuntu"],
  [/\bdebian\b/i, "debian"],
  [/\bfedora\b/i, "fedora"],
  [/\barch\s*linux\b/i, "arch"],
  [/\bunraid\b/i, "unraid"],
  // /etc/os-release ID= output (e.g., from `cat /etc/os-release`)
  [/\bID=["']?nixos["']?/i, "nixos"],
  [/\bID=["']?ubuntu["']?/i, "ubuntu"],
  [/\bID=["']?debian["']?/i, "debian"],
  [/\bID=["']?fedora["']?/i, "fedora"],
  [/\bID=["']?arch["']?/i, "arch"],
  // NixOS-specific patterns (nix-shell prompt, nixos-rebuild)
  [/\bnix-shell\b/, "nixos"],
  [/\bnixos-rebuild\b/, "nixos"],
  [/\bnix-env\b/, "nixos"],
];

/** Strip ANSI escape sequences from raw PTY output */
const ANSI_RE = /\x1b\[[0-9;]*[a-zA-Z]|\x1b\].*?(?:\x07|\x1b\\)/g;

/**
 * Scan arbitrary text (scrollback, MOTD, banners) for distro indicators.
 * Strips ANSI escape codes before matching. Returns the first match or null.
 */
export function detectDistroFromText(text: string): DistroId | null {
  const clean = text.replace(ANSI_RE, "");
  for (const [pattern, id] of DISTRO_TEXT_PATTERNS) {
    if (pattern.test(clean)) return id;
  }
  return null;
}
