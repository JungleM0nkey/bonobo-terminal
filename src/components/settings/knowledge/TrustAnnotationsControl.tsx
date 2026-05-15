import { useMemo } from "react";
import type { McpTransportType } from "../../../types/api.js";
import classes from "./TrustAnnotationsControl.module.css";

/** Mirrors `defaultTrust(transport)` in server/src/services/mcp/mcpClient.ts.
 *  The two MUST stay in sync — the UI's "Default (X)" label is the only
 *  surface that tells the user what hitting the Default button will do. */
function defaultTrustForTransport(transport: McpTransportType | undefined): boolean {
  return transport === "stdio";
}

type Mode = "default" | "trust" | "no-trust";

interface TrustAnnotationsControlProps {
  /** Current explicit override on the server. `undefined` means no
   *  override has been set — the transport-derived default applies. */
  value: boolean | undefined;
  transport: McpTransportType | undefined;
  /** Called with `null` to clear the override (revert to default), or a
   *  boolean to set an explicit value. The PATCH route accepts both. */
  onChange: (next: boolean | null) => void;
}

/**
 * Three-state control for the per-MCP-server trustAnnotations setting.
 * Replaces a binary toggle so the user can revert to the transport-derived
 * default after setting an explicit value (the prior toggle was lossy —
 * once flipped, there was no way back to "follow transport default").
 *
 * The "Default" button label tells the user what default actually means for
 * THIS server (e.g. "Default (sse: untrusted)") so they don't have to look
 * up the transport-default mapping in their head.
 */
export function TrustAnnotationsControl({
  value,
  transport,
  onChange,
}: TrustAnnotationsControlProps) {
  const mode: Mode =
    value === undefined ? "default" : value ? "trust" : "no-trust";

  const defaultLabel = useMemo(() => {
    if (!transport) return "Default";
    const trust = defaultTrustForTransport(transport);
    return `Default (${transport}: ${trust ? "trusted" : "untrusted"})`;
  }, [transport]);

  return (
    <div className={classes.group} role="radiogroup" aria-label="Trust annotations">
      <button
        type="button"
        role="radio"
        aria-checked={mode === "default"}
        className={classes.btn}
        data-active={mode === "default" || undefined}
        onClick={() => mode !== "default" && onChange(null)}
        title="Use the transport-derived default. Clears any explicit override."
      >
        {defaultLabel}
      </button>
      <button
        type="button"
        role="radio"
        aria-checked={mode === "trust"}
        className={classes.btn}
        data-active={mode === "trust" || undefined}
        onClick={() => mode !== "trust" && onChange(true)}
        title="Always allow MCP annotations to lower a tool's risk tier"
      >
        Trust
      </button>
      <button
        type="button"
        role="radio"
        aria-checked={mode === "no-trust"}
        className={classes.btn}
        data-active={mode === "no-trust" || undefined}
        onClick={() => mode !== "no-trust" && onChange(false)}
        title="Never let MCP annotations lower a tool's risk tier"
      >
        Don&rsquo;t
      </button>
    </div>
  );
}
