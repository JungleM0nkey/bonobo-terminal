import { useEffect, useState } from "react";
import type { ModelPreset } from "@bonobo/ui";
import { AuthorAvatar, AvatarInitials } from "../../views/models/components/AuthorAvatar.js";
import { providerLogoUrlFor } from "../../views/models/components/providerIcons.js";
import classes from "../../views/models/components/AuthorAvatar.module.css";

interface Props {
  /** Full preset — preferred. Resolves preset.avatarAuthor and label. */
  preset?: ModelPreset;
  /** Override or alternative when no full preset is available. */
  avatarAuthor?: string | null;
  /** Used for the initials fallback when avatarAuthor is missing. */
  presetLabel?: string;
  size?: number;
  className?: string;
}

/** Sticky failure cache for provider favicons (mirrors ProviderAvatar.tsx).
 *  Keys on provider display name so subsequent renders skip the broken
 *  `<img>` load entirely. */
const failedProviders = new Set<string>();

/** Cross-app avatar for a model preset.
 *
 *  Resolution order:
 *    1. preset.avatarAuthor (or `avatarAuthor` prop) → real HF avatar via <AuthorAvatar>
 *    2. preset.provider matches a known cloud provider → favicon via DDG proxy.
 *       Used for Anthropic (model IDs like "claude-opus-4-7" have no HF org
 *       prefix so step 1 produces an "A" badge instead of a Claude logo).
 *    3. Deterministic initials badge keyed off preset.label / presetLabel.
 */
export function ModelAvatar({
  preset,
  avatarAuthor,
  presetLabel,
  size = 20,
  className,
}: Props) {
  const author = preset?.avatarAuthor ?? avatarAuthor ?? null;
  const label = preset?.label ?? presetLabel ?? "";

  if (author) {
    return <AuthorAvatar author={author} size={size} className={className} />;
  }

  return (
    <ProviderFaviconOrInitials
      providerName={preset?.provider ?? null}
      label={label}
      size={size}
      className={className}
    />
  );
}

interface FaviconProps {
  providerName: string | null;
  label: string;
  size: number;
  className?: string;
}

function ProviderFaviconOrInitials({ providerName, label, size, className }: FaviconProps) {
  const logoUrl = providerLogoUrlFor(providerName);
  const initiallyErrored = providerName ? failedProviders.has(providerName) : false;
  const [errored, setErrored] = useState(initiallyErrored);

  useEffect(() => {
    setErrored(providerName ? failedProviders.has(providerName) : false);
  }, [providerName]);

  if (!logoUrl || errored) {
    return <AvatarInitials seed={label} size={size} className={className} />;
  }

  return (
    <span
      className={`${classes.avatar}${className ? ` ${className}` : ""}`}
      style={{ width: size, height: size }}
      title={providerName ?? label}
    >
      <img
        src={logoUrl}
        alt={providerName ?? label}
        className={classes.img}
        loading="lazy"
        onError={() => {
          if (providerName) failedProviders.add(providerName);
          setErrored(true);
        }}
      />
    </span>
  );
}
