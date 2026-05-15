import { useEffect, useState } from "react";
import { AvatarInitials } from "./AuthorAvatar.js";
import classes from "./AuthorAvatar.module.css";
import type { RemoteProvider } from "@bonobo/shared-schemas";
import { PROVIDER_DOMAINS, providerLogoUrl } from "./providerIcons.js";

interface ProviderAvatarProps {
  provider: RemoteProvider;
  size?: number;
  className?: string;
}

/** Sticky failure cache: once an `<img>` for a given provider 404s, every
 *  subsequent render falls straight through to the monogram. Avoids the
 *  visual flicker of "load → 404 → swap to fallback" on re-mount. */
const failedDomains = new Set<string>();

/**
 * Avatar thumbnail for a remote-models provider. Fetches the favicon from
 * DuckDuckGo's icon proxy (~48px PNG, no API key). Falls back to the
 * deterministic-hue `AvatarInitials` monogram when:
 *   - the provider has no domain mapping (defensive)
 *   - the logo URL has previously failed in this session
 *   - the `<img>` element fails to load (404, blocked, network error)
 */
export function ProviderAvatar({
  provider,
  size = 24,
  className,
}: ProviderAvatarProps) {
  const domain = PROVIDER_DOMAINS[provider.providerId];
  const logoUrl = domain ? providerLogoUrl(domain) : null;
  const [errored, setErrored] = useState(
    () => domain !== undefined && failedDomains.has(domain),
  );

  // Reset error when the provider switches (new domain deserves a fresh try).
  useEffect(() => {
    setErrored(domain !== undefined && failedDomains.has(domain));
  }, [domain]);

  if (!logoUrl || errored) {
    return (
      <AvatarInitials
        seed={provider.displayName}
        label={provider.displayName}
        size={size}
        className={className}
      />
    );
  }

  return (
    <span
      className={`${classes.avatar}${className ? ` ${className}` : ""}`}
      style={{ width: size, height: size }}
      title={provider.displayName}
    >
      <img
        src={logoUrl}
        alt={provider.displayName}
        className={classes.img}
        loading="lazy"
        onError={() => {
          if (domain) failedDomains.add(domain);
          setErrored(true);
        }}
      />
    </span>
  );
}
