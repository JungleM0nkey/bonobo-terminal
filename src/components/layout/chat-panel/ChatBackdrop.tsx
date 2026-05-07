import logoSrc from "../../../assets/bonobo_laptop-no-bg.png";
import classes from "./ChatBackdrop.module.css";

export function ChatBackdrop() {
  return (
    <div className={classes.backdrop}>
      <img src={logoSrc} alt="" className={classes.backdropLogo} />
      <div className={classes.backdropTitle}>
        <span>bonobo</span>
        <span>terminal</span>
      </div>
    </div>
  );
}
