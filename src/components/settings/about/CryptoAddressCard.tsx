import { useState } from "react";
import type { Icon as TablerIcon } from "@tabler/icons-react";
import { IconCheck, IconCopy } from "@tabler/icons-react";
import classes from "./CryptoAddressCard.module.css";

export interface CryptoEntry {
  /** Stable key for React reconciliation + per-row copy-feedback state. */
  id: string;
  /** Full address — what gets copied to clipboard. */
  address: string;
  /** Short network label for assistive tech + hover title. */
  network: string;
  /** Leading network glyph (e.g. IconBolt, IconCurrencyBitcoin). */
  Icon: TablerIcon;
  /** Per-rail accent — drives the leading-icon hue + focus ring. */
  iconColor: string;
  /** Optional display override when the address is too long for one row
   *  (e.g. 62-char bech32). The full address is still what gets copied. */
  display?: string;
  /** Extra context for the title attribute — typically network constraints
   *  ("Lightning only", "BTC mainnet only — sending other coins = lost funds"). */
  hint?: string;
}

export interface CryptoAddressCardProps {
  entries: CryptoEntry[];
}

/** Single bordered card grouping one or more copy-on-click crypto donation
 *  addresses. Stretches to its parent's flex cross-axis width so a sibling
 *  CTA above (e.g. the BMC button slot) drives a uniform card width. */
export function CryptoAddressCard({ entries }: CryptoAddressCardProps) {
  // One row's copy pulse shouldn't flash the other — track which id is
  // currently in the "just-copied" state.
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const onCopy = (entry: CryptoEntry) => {
    void navigator.clipboard.writeText(entry.address);
    setCopiedId(entry.id);
    setTimeout(() => {
      setCopiedId((prev) => (prev === entry.id ? null : prev));
    }, 1500);
  };

  return (
    <div className={classes.card}>
      {entries.map((entry) => {
        const isCopied = copiedId === entry.id;
        const title = entry.hint
          ? `${entry.network} — click to copy. ${entry.hint}`
          : `${entry.network} — click to copy.`;
        return (
          <button
            key={entry.id}
            type="button"
            onClick={() => onCopy(entry)}
            className={classes.row}
            aria-label={`Copy ${entry.network} address ${entry.address} to clipboard`}
            title={title}
            style={{ "--accent": entry.iconColor } as React.CSSProperties}
          >
            <entry.Icon
              size={14}
              stroke={2}
              className={classes.icon}
              aria-hidden="true"
            />
            <span className={classes.label}>{entry.display ?? entry.address}</span>
            {isCopied ? (
              <IconCheck
                size={13}
                stroke={2.25}
                className={classes.check}
                aria-hidden="true"
              />
            ) : (
              <IconCopy
                size={13}
                stroke={1.75}
                className={classes.copy}
                aria-hidden="true"
              />
            )}
          </button>
        );
      })}
    </div>
  );
}
