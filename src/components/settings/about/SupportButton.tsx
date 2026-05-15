import classes from "./SupportButton.module.css";

const BMC_URL = "https://buymeacoffee.com/bonoboterminal";

/** Hand-styled BMaC button. Avoids loading the official CDN script
 *  (cdnjs.buymeacoffee.com/.../button.prod.min.js) so the about page
 *  stays zero-network-dep until the user clicks through. Colors mirror
 *  the script's data-* attributes (#40DCA5 bg, #FFDD00 coffee). */
export function SupportButton() {
  return (
    <a
      href={BMC_URL}
      target="_blank"
      rel="noopener noreferrer"
      className={classes.button}
      aria-label="Support bonobo-terminal on Buy Me a Coffee"
    >
      <span className={classes.coffee} aria-hidden="true" style={{ color: "#FFDD00" }}>
        ☕
      </span>
      Buy me a coffee
    </a>
  );
}
