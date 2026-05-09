import type { ReactNode, CSSProperties } from "react";

/**
 * Hand-crafted user avatar set. Each entry is a colored disc with a monoline
 * SVG glyph. Glyphs are authored against a 24×24 viewBox using `currentColor`
 * strokes so they scale and re-tint cleanly. Disc background uses our
 * `--bonobo-color-{hue}-{shade}` tokens via color-mix for a soft, themed look
 * that works in both color schemes.
 */

export interface UserAvatarDef {
  id: string;
  label: string;
  /** Bonobo palette hue token name (e.g. "yellow" → --bonobo-color-yellow-6). */
  hue: string;
  /** Inline SVG glyph rendered inside the disc (24×24 viewBox, stroke=currentColor). */
  glyph: ReactNode;
}

const STROKE = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.6,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

/* ── Glyphs ───────────────────────────────────────────────── */

// Brand: a stylized ape face — round head, two ear arcs, a curved muzzle.
const ApeGlyph = (
  <g {...STROKE}>
    <circle cx="12" cy="13" r="6" />
    <path d="M6 9.5c-1.2 0-2 1.2-1.5 2.4M18 9.5c1.2 0 2 1.2 1.5 2.4" />
    <path d="M9 14c1 1.6 5 1.6 6 0" />
    <circle cx="9.5" cy="12" r="0.6" fill="currentColor" />
    <circle cx="14.5" cy="12" r="0.6" fill="currentColor" />
  </g>
);

// Owl: two big eyes + horns + perched body
const OwlGlyph = (
  <g {...STROKE}>
    <path d="M6 9 L8 6 M18 9 L16 6" />
    <ellipse cx="12" cy="13" rx="6" ry="6" />
    <circle cx="9.5" cy="12" r="1.6" />
    <circle cx="14.5" cy="12" r="1.6" />
    <circle cx="9.5" cy="12" r="0.5" fill="currentColor" />
    <circle cx="14.5" cy="12" r="0.5" fill="currentColor" />
    <path d="M11 15.5 L12 16.5 L13 15.5" />
  </g>
);

// Cat: triangle ears + whiskers + dot eyes
const CatGlyph = (
  <g {...STROKE}>
    <path d="M6 8 L8 11 M18 8 L16 11" />
    <path d="M5 11c0 4 3 7 7 7s7-3 7-7" />
    <circle cx="10" cy="13" r="0.6" fill="currentColor" />
    <circle cx="14" cy="13" r="0.6" fill="currentColor" />
    <path d="M11 16 L13 16" />
    <path d="M7 14 L9 14.5 M17 14 L15 14.5" />
  </g>
);

// Fox: pointy ears, slim face, sharp nose
const FoxGlyph = (
  <g {...STROKE}>
    <path d="M5 7 L8 11 L12 9 L16 11 L19 7" />
    <path d="M8 11c0 4 2 7 4 7s4-3 4-7" />
    <circle cx="10" cy="13" r="0.6" fill="currentColor" />
    <circle cx="14" cy="13" r="0.6" fill="currentColor" />
    <path d="M11.5 15.5 L12 16 L12.5 15.5" />
  </g>
);

// Robot: square head, antenna, eye slot
const RobotGlyph = (
  <g {...STROKE}>
    <path d="M12 5 L12 7" />
    <circle cx="12" cy="4.5" r="0.6" fill="currentColor" />
    <rect x="6" y="7" width="12" height="11" rx="2" />
    <path d="M9 12 L11 12 M13 12 L15 12" />
    <path d="M10 16 L14 16" />
  </g>
);

// Ghost: rounded top, wavy bottom, two dot eyes
const GhostGlyph = (
  <g {...STROKE}>
    <path d="M6 12c0-3.3 2.7-6 6-6s6 2.7 6 6v6l-1.5-1.2L15 18l-1.5-1.2L12 18l-1.5-1.2L9 18l-1.5-1.2L6 18Z" />
    <circle cx="10" cy="12" r="0.7" fill="currentColor" />
    <circle cx="14" cy="12" r="0.7" fill="currentColor" />
  </g>
);

// Wizard: pointy hat with star
const WizardGlyph = (
  <g {...STROKE}>
    <path d="M12 4 L7 16 L17 16 Z" />
    <path d="M5 18 L19 18" />
    <path d="M12 9.5 L12.6 11 L14 11.2 L13 12.2 L13.3 13.7 L12 13 L10.7 13.7 L11 12.2 L10 11.2 L11.4 11 Z" fill="currentColor" stroke="none" />
  </g>
);

// Brain: stylized two-lobe brain
const BrainGlyph = (
  <g {...STROKE}>
    <path d="M9 7c-2 0-3.5 1.5-3.5 3.5 0 .8.3 1.6.8 2.2C5.5 13.4 5 14.4 5 15.5 5 17.4 6.6 19 8.5 19c.8 0 1.6-.3 2.2-.8 .3.5.7.8 1.3.8s1-.3 1.3-.8c.6.5 1.4.8 2.2.8 1.9 0 3.5-1.6 3.5-3.5 0-1.1-.5-2.1-1.3-2.8.5-.6.8-1.4.8-2.2C18.5 8.5 17 7 15 7c-1 0-1.9.4-2.5 1.1C11.9 7.4 11 7 9 7Z" />
    <path d="M12 8.1 L12 19" />
  </g>
);

// Prompt: terminal-style "_>"
const PromptGlyph = (
  <g {...STROKE}>
    <path d="M5 17 L9 17" />
    <path d="M11 9 L17 13 L11 17" />
  </g>
);

// Hash: # symbol
const HashGlyph = (
  <g {...STROKE}>
    <path d="M9 5 L7 19 M17 5 L15 19 M5 10 L19 10 M5 15 L19 15" />
  </g>
);

// Tilde: ~ wave
const TildeGlyph = (
  <g {...STROKE}>
    <path d="M5 14 c2 -4 4 -4 7 0 s5 4 7 0" />
    <circle cx="6" cy="9" r="0.6" fill="currentColor" />
    <circle cx="18" cy="9" r="0.6" fill="currentColor" />
  </g>
);

// Sigil: hexagon with center dot — minimal geometric mark
const SigilGlyph = (
  <g {...STROKE}>
    <path d="M12 4 L19 8 L19 16 L12 20 L5 16 L5 8 Z" />
    <path d="M12 9 L15.5 11 L15.5 14 L12 16 L8.5 14 L8.5 11 Z" />
  </g>
);

/* ── Set ──────────────────────────────────────────────────── */

export const USER_AVATARS: UserAvatarDef[] = [
  { id: "ape", label: "Ape", hue: "yellow", glyph: ApeGlyph },
  { id: "owl", label: "Owl", hue: "indigo", glyph: OwlGlyph },
  { id: "cat", label: "Cat", hue: "orange", glyph: CatGlyph },
  { id: "fox", label: "Fox", hue: "red", glyph: FoxGlyph },
  { id: "robot", label: "Robot", hue: "gray", glyph: RobotGlyph },
  { id: "ghost", label: "Ghost", hue: "violet", glyph: GhostGlyph },
  { id: "wizard", label: "Wizard", hue: "blue", glyph: WizardGlyph },
  { id: "brain", label: "Brain", hue: "pink", glyph: BrainGlyph },
  { id: "prompt", label: "Prompt", hue: "green", glyph: PromptGlyph },
  { id: "hash", label: "Hash", hue: "teal", glyph: HashGlyph },
  { id: "tilde", label: "Tilde", hue: "cyan", glyph: TildeGlyph },
  { id: "sigil", label: "Sigil", hue: "lime", glyph: SigilGlyph },
];

export const DEFAULT_USER_AVATAR_ID = "ape";

export function findUserAvatar(id: string | null | undefined): UserAvatarDef {
  if (!id) return USER_AVATARS[0];
  return USER_AVATARS.find((a) => a.id === id) ?? USER_AVATARS[0];
}

/* ── Component ────────────────────────────────────────────── */

interface UserAvatarProps {
  avatarId: string | null | undefined;
  size?: number;
  className?: string;
  onClick?: () => void;
  title?: string;
}

/**
 * Renders the chosen avatar as a colored disc with a centered glyph. The disc
 * background blends the hue's mid-shade with neutral surface so it reads on
 * both light and dark themes; the glyph itself uses the white token for
 * maximum contrast over saturated discs and falls back gracefully on gray.
 */
export function UserAvatar({ avatarId, size = 20, className, onClick, title }: UserAvatarProps) {
  const def = findUserAvatar(avatarId);
  const style: CSSProperties = {
    width: size,
    height: size,
    borderRadius: "50%",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    background: `color-mix(in srgb, var(--bonobo-color-${def.hue}-6) 78%, var(--bonobo-color-dark-9) 22%)`,
    color: "var(--bonobo-color-white)",
    border: "1px solid color-mix(in srgb, var(--bonobo-color-border) 60%, transparent)",
    cursor: onClick ? "pointer" : undefined,
    transition: "transform 80ms ease, box-shadow 80ms ease",
    lineHeight: 0,
    boxSizing: "border-box",
  };

  const svg = (
    <svg width={size * 0.7} height={size * 0.7} viewBox="0 0 24 24" aria-hidden="true">
      {def.glyph}
    </svg>
  );

  if (onClick) {
    return (
      <button
        type="button"
        className={className}
        style={style}
        onClick={onClick}
        title={title ?? `Avatar: ${def.label} — click to change`}
        aria-label={title ?? `Change avatar (currently ${def.label})`}
      >
        {svg}
      </button>
    );
  }

  return (
    <span className={className} style={style} title={title ?? def.label} aria-label={def.label}>
      {svg}
    </span>
  );
}
