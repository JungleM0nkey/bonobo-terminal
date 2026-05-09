import { useUIStore } from "../../../stores/uiStore.js";
import classes from "./StatusBar.module.css";

export function ContextStats() {
  const tokens = useUIStore((s) => s.streamingTokens);
  const contextUsed = useUIStore((s) => s.contextUsed);
  const contextMax = useUIStore((s) => s.contextMax);
  return (
    <>
      <span className={classes.label}>{tokens.toLocaleString()} tok</span>
      {contextMax > 0 && (
        <span className={classes.label}>
          {contextUsed.toLocaleString()}/{contextMax.toLocaleString()} ctx
        </span>
      )}
    </>
  );
}
