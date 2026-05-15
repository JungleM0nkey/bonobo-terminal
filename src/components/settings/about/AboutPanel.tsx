import {
  IconWorld,
  IconLicense,
  IconMail,
  IconHeart,
  IconBolt,
  IconCurrencyBitcoin,
} from "@tabler/icons-react";
import pkg from "../../../package.json";
import { SupportButton } from "./SupportButton";
import { CryptoAddressCard, type CryptoEntry } from "./CryptoAddressCard";
import classes from "./AboutPanel.module.css";

const LN_ADDRESS = "legitm0nkey@shakepay.me";
const BTC_ADDRESS = "bc1qjjn5tgzf079e8nxlt33swex2fyutsth52y5jetqqushscut7uj0s9vfqtv";
// Bech32 mainnet addresses are 62 chars — truncate the middle so the row fits
// the shared card width without horizontal scroll. Both ends are diagnostic
// enough that users can eyeball-verify a paste against this label.
const BTC_DISPLAY = `${BTC_ADDRESS.slice(0, 10)}…${BTC_ADDRESS.slice(-8)}`;

// Per-rail accents. Lightning gets a brighter electric yellow ("bolt" energy);
// on-chain BTC keeps the canonical Bitcoin orange. Distinct colors at a
// glance reduce the risk of pasting into the wrong wallet form.
const LN_YELLOW = "#fbbf24";
const BTC_ORANGE = "#f7931a";

const DONATION_ENTRIES: CryptoEntry[] = [
  {
    id: "lightning",
    network: "Bitcoin via Lightning Network",
    address: LN_ADDRESS,
    Icon: IconBolt,
    iconColor: LN_YELLOW,
    hint: "Lightning only — do not send on-chain BTC to this address.",
  },
  {
    id: "btc-onchain",
    network: "Bitcoin (BTC) on-chain",
    address: BTC_ADDRESS,
    display: BTC_DISPLAY,
    Icon: IconCurrencyBitcoin,
    iconColor: BTC_ORANGE,
    hint: "BTC mainnet only — sending BCH or any other coin will result in lost funds.",
  },
];

const HOMEPAGE_URL = "https://bonobo.sh";
const LICENSE_URL = "https://bonobo.sh/license";
const CONTACT_EMAIL = "dev@bonobo.sh";

export function AboutPanel() {
  return (
    <div className={classes.panel}>
      <img
        src="/branding/bmac-avatar-charcoal.png"
        alt="bonobo-terminal mascot"
        className={classes.avatar}
      />

      <h2 className={classes.title}>
        <span className={classes.name}>bonobo-terminal</span>
        <span className={classes.version}>v{pkg.version}</span>
      </h2>

      <p className={classes.tagline}>
        A local-first AI workstation that brings your terminal, chat, code, and
        knowledge into one place. Your models, your data, your machine.
      </p>

      <div className={classes.links}>
        <a
          href={HOMEPAGE_URL}
          target="_blank"
          rel="noopener noreferrer"
          className={classes.link}
        >
          <IconWorld size={12} stroke={1.75} aria-hidden="true" />
          bonobo.sh
        </a>
        <span className={classes.linkSeparator} aria-hidden="true">
          ·
        </span>
        <a
          href={LICENSE_URL}
          target="_blank"
          rel="noopener noreferrer"
          className={classes.link}
        >
          <IconLicense size={12} stroke={1.75} aria-hidden="true" />
          License
        </a>
        <span className={classes.linkSeparator} aria-hidden="true">
          ·
        </span>
        <a href={`mailto:${CONTACT_EMAIL}`} className={classes.link}>
          <IconMail size={12} stroke={1.75} aria-hidden="true" />
          {CONTACT_EMAIL}
        </a>
      </div>

      <hr className={classes.divider} />

      <h3 className={classes.supportHeading}>
        <IconHeart size={13} stroke={1.75} aria-hidden="true" />
        Support development
      </h3>
      <p className={classes.supportBlurb}>
        Coffee buys keyboard time. Better local-model tooling, faster
        inference, and the long-tail polish that makes self-hosted feel
        premium.
      </p>

      <div className={classes.supportStack}>
        <CryptoAddressCard entries={DONATION_ENTRIES} />
        <div className={classes.supportPrimary}>
          <SupportButton />
        </div>
      </div>
    </div>
  );
}
