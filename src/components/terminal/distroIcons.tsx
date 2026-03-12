import {
  siUbuntu,
  siNixos,
  siDebian,
  siFedora,
  siArchlinux,
  siUnraid,
  siApple,
  siLinux,
} from "simple-icons";
import { IconTerminal2 } from "@tabler/icons-react";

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

interface SimpleIcon {
  path: string;
  hex: string;
  title: string;
}

// Windows SVG path (not in simple-icons)
const WINDOWS_PATH =
  "M0 3.449L9.75 2.1v9.451H0m10.949-9.602L24 0v11.4H10.949M0 12.6h9.75v9.451L0 20.699M10.949 12.6H24V24l-12.9-1.801";

const ICON_MAP: Record<string, SimpleIcon | null> = {
  ubuntu: siUbuntu,
  nixos: siNixos,
  debian: siDebian,
  fedora: siFedora,
  arch: siArchlinux,
  unraid: siUnraid,
  macos: siApple,
  linux: siLinux,
  windows: { path: WINDOWS_PATH, hex: "0078D4", title: "Windows" },
};

interface DistroIconProps {
  distro: DistroId;
  size?: number;
  className?: string;
}

export function DistroIcon({ distro, size = 128, className }: DistroIconProps) {
  const icon = ICON_MAP[distro];

  if (!icon) {
    // Fallback: terminal icon for "unknown"
    return <IconTerminal2 size={size} stroke={1} className={className} />;
  }

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      className={className}
    >
      <path d={icon.path} fill="currentColor" />
    </svg>
  );
}
