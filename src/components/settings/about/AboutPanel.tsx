import { IconWorld, IconLicense, IconMail, IconHeart } from "@tabler/icons-react";
import pkg from "../../../package.json";
import { SupportButton } from "./SupportButton";
import classes from "./AboutPanel.module.css";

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

      <SupportButton />
    </div>
  );
}
