import { useCallback } from "react";
import { IconKey, IconArrowsShuffle2 } from "@tabler/icons-react";
import { useAppStore } from "../../stores/appStore";
import classes from "./AuthErrorBlock.module.css";

interface AuthErrorBlockProps {
  message: string;
}

export function AuthErrorBlock({ message }: AuthErrorBlockProps) {
  const handleUpdateKey = useCallback(() => {
    useAppStore.getState().openSettingsTab("remote");
  }, []);

  const handleSwitchModel = useCallback(() => {
    useAppStore.getState().openSettingsTab("local");
  }, []);

  return (
    <div className={classes.root}>
      <div className={classes.header}>
        <IconKey size={13} stroke={1.5} className={classes.icon} />
        <span className={classes.label}>Auth Error</span>
        <span className={classes.message}>{message}</span>
      </div>
      <div className={classes.actions}>
        <button className={classes.btn} onClick={handleUpdateKey} title="Open settings to update API key">
          <IconKey size={12} stroke={1.5} />
          Update API Key
        </button>
        <button className={classes.btn} onClick={handleSwitchModel} title="Open settings to switch model">
          <IconArrowsShuffle2 size={12} stroke={1.5} />
          Switch Model
        </button>
      </div>
    </div>
  );
}
