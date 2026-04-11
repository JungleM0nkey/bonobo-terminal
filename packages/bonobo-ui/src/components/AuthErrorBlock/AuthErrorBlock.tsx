import { IconKey, IconArrowsShuffle2 } from "@tabler/icons-react";
import classes from "./AuthErrorBlock.module.css";

export interface AuthErrorBlockProps {
  message: string;
  /** Called when the user clicks "Update API Key". */
  onUpdateKey?: () => void;
  /** Called when the user clicks "Switch Model". */
  onSwitchModel?: () => void;
}

export function AuthErrorBlock({ message, onUpdateKey, onSwitchModel }: AuthErrorBlockProps) {
  return (
    <div className={classes.root}>
      <div className={classes.header}>
        <IconKey size={13} stroke={1.5} className={classes.icon} />
        <span className={classes.label}>Auth Error</span>
        <span className={classes.message}>{message}</span>
      </div>
      <div className={classes.actions}>
        {onUpdateKey && (
          <button className={classes.btn} onClick={onUpdateKey} title="Update API key">
            <IconKey size={12} stroke={1.5} />
            Update API Key
          </button>
        )}
        {onSwitchModel && (
          <button className={classes.btn} onClick={onSwitchModel} title="Switch model">
            <IconArrowsShuffle2 size={12} stroke={1.5} />
            Switch Model
          </button>
        )}
      </div>
    </div>
  );
}
