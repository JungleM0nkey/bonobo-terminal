import { useEffect, useState } from "react";
import { apiGetAuthor } from "../../../services/modelPortalApi.js";
import classes from "./AuthorAvatar.module.css";

// Module-level cache keyed by author name. The backend caches for 6h too;
// this cache just avoids duplicate API calls when the same author appears
// across many cards on screen at once.
const urlCache = new Map<string, string | null>();
const inflight = new Map<string, Promise<string | null>>();

function resolveAuthor(author: string): Promise<string | null> {
  const cached = urlCache.get(author);
  if (cached !== undefined) return Promise.resolve(cached);
  const existing = inflight.get(author);
  if (existing) return existing;
  const promise = apiGetAuthor(author)
    .then(({ data }) => {
      urlCache.set(author, data.avatarUrl);
      inflight.delete(author);
      return data.avatarUrl;
    })
    .catch(() => {
      urlCache.set(author, null);
      inflight.delete(author);
      return null;
    });
  inflight.set(author, promise);
  return promise;
}

/** Deterministic hue for the fallback initial-letter avatar. Keeps the
 *  same author showing the same color across renders and across the app. */
function hashHue(author: string): number {
  let h = 0;
  for (let i = 0; i < author.length; i++) {
    h = (h * 31 + author.charCodeAt(i)) >>> 0;
  }
  return h % 360;
}

interface Props {
  author: string;
  size?: number;
  className?: string;
}

export function AuthorAvatar({ author, size = 24, className }: Props) {
  const [url, setUrl] = useState<string | null | undefined>(() =>
    urlCache.has(author) ? urlCache.get(author) ?? null : undefined,
  );
  const [errored, setErrored] = useState(false);

  useEffect(() => {
    if (urlCache.has(author)) {
      setUrl(urlCache.get(author) ?? null);
      setErrored(false);
      return;
    }
    setUrl(undefined);
    setErrored(false);
    let cancelled = false;
    resolveAuthor(author).then((u) => {
      if (!cancelled) setUrl(u);
    });
    return () => { cancelled = true; };
  }, [author]);

  const showImage = typeof url === "string" && url.length > 0 && !errored;
  const style = { width: size, height: size };

  if (showImage) {
    return (
      <span className={`${classes.avatar}${className ? ` ${className}` : ""}`} style={style}>
        <img
          src={url}
          alt={author}
          className={classes.img}
          loading="lazy"
          onError={() => setErrored(true)}
        />
      </span>
    );
  }

  const initial = author.charAt(0).toUpperCase() || "?";
  const hue = hashHue(author);
  return (
    <span
      className={`${classes.avatar}${className ? ` ${className}` : ""}`}
      style={{
        ...style,
        background: `hsl(${hue}deg 45% 28%)`,
      }}
      title={author}
    >
      <span className={classes.fallback} style={{ fontSize: Math.round(size * 0.45) }}>
        {initial}
      </span>
    </span>
  );
}
