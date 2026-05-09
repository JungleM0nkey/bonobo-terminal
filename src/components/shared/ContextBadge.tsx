import { Tooltip } from "@bonobo/ui";
import { IconRuler } from "@tabler/icons-react";
import classes from "./ContextBadge.module.css";

interface ContextBadgeProps {
  /** Token count. Pass null/0/undefined to render nothing. */
  value: number | null | undefined;
  /** Tooltip label override. Defaults to "{n} context tokens". */
  tooltip?: string;
  /** Variant — `default` is the standard mono chip used in card metadata.
   *  `muted` dims it for less-prominent surfaces. */
  variant?: "default" | "muted";
  className?: string;
}

/**
 * Compact mono chip showing a model's context window. Adopted across
 * LocalModelCard, RemoteCatalogRow, ModelDetailWindow — anywhere a row
 * surfaces context size. Returns `null` when the value is missing so
 * callers can drop it into card meta unconditionally.
 */
export function ContextBadge({
  value,
  tooltip,
  variant = "default",
  className,
}: ContextBadgeProps) {
  const formatted = formatContextTokens(value);
  if (!formatted) return null;
  const label = tooltip ?? `${value?.toLocaleString() ?? formatted} context tokens`;
  return (
    <Tooltip label={label} position="top">
      <span
        className={`${classes.badge} ${variant === "muted" ? classes.muted : ""}${
          className ? ` ${className}` : ""
        }`}
      >
        <IconRuler size={11} aria-hidden />
        <span className={classes.text}>{formatted}</span>
      </span>
    </Tooltip>
  );
}

/** Format a token count as a compact string ("200k" / "1.5M" / "512"). */
export function formatContextTokens(
  tokens: number | null | undefined,
): string | null {
  if (tokens == null || tokens <= 0) return null;
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}k`;
  return String(tokens);
}
