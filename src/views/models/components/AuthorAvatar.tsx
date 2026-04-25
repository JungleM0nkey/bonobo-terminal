import { useEffect, useState } from "react";
import { useModelAvatarStore } from "../../../stores/modelAvatarStore.js";
import classes from "./AuthorAvatar.module.css";

/** Deterministic hue for the fallback initial-letter avatar. Keeps the
 *  same author showing the same color across renders and across the app. */
function hashHue(seed: string): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) {
    h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return h % 360;
}

interface InitialsProps {
  /** Drives the deterministic color and the displayed letter. */
  seed: string;
  /** Tooltip text. Defaults to seed. */
  label?: string;
  size?: number;
  className?: string;
}

/** Initial-letter fallback avatar. Used both as <AuthorAvatar>'s fallback
 *  and as <ModelAvatar>'s no-author fallback so the visual and CSS surface
 *  stay in one place. */
export function AvatarInitials({ seed, label, size = 24, className }: InitialsProps) {
  const text = seed || "?";
  const initial = text.charAt(0).toUpperCase() || "?";
  const hue = hashHue(text);
  return (
    <span
      className={`${classes.avatar}${className ? ` ${className}` : ""}`}
      style={{
        width: size,
        height: size,
        background: `hsl(${hue}deg 45% 28%)`,
      }}
      title={label ?? text}
    >
      <span className={classes.fallback} style={{ fontSize: Math.round(size * 0.45) }}>
        {initial}
      </span>
    </span>
  );
}

interface Props {
  author: string;
  size?: number;
  className?: string;
}

export function AuthorAvatar({ author, size = 24, className }: Props) {
  // Read directly from the store. Selecting the field keeps the component
  // reactive without an internal useState mirror, which would lag by a tick
  // and trigger redundant re-renders.
  const entry = useModelAvatarStore((s) => s.entries[author]);
  const resolve = useModelAvatarStore((s) => s.resolve);
  const [imgErrored, setImgErrored] = useState(false);

  useEffect(() => {
    if (entry) return;
    void resolve(author);
  }, [author, entry, resolve]);

  // Reset error state when the resolved URL changes — a new URL deserves a
  // fresh chance to load. The local `imgErrored` only covers the case where
  // the cached URL itself fails to fetch (network/404 on the image asset).
  useEffect(() => { setImgErrored(false); }, [entry?.url]);

  const url = entry?.url ?? null;
  const showImage = typeof url === "string" && url.length > 0 && !imgErrored;

  if (showImage) {
    return (
      <span
        className={`${classes.avatar}${className ? ` ${className}` : ""}`}
        style={{ width: size, height: size }}
      >
        <img
          src={url}
          alt={author}
          className={classes.img}
          loading="lazy"
          onError={() => setImgErrored(true)}
        />
      </span>
    );
  }

  return <AvatarInitials seed={author} size={size} className={className} />;
}
