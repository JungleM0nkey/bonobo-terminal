import { IconX } from "@tabler/icons-react";
import type { UpdateToastState } from "./useUpdateAvailability";
import classes from "./UpdateToast.module.css";

interface UpdateToastProps {
  toast: UpdateToastState;
  dismissing: boolean;
  onClick: () => void;
  onDismiss: () => void;
}

export function UpdateToast({ toast, dismissing, onClick, onDismiss }: UpdateToastProps) {
  return (
    <div className={`${classes.updateToast} ${dismissing ? classes.updateToastOut : ""}`}>
      <div className={classes.updateToastAccent} />
      <div className={classes.updateToastContent} onClick={onClick}>
        <div className={classes.updateToastTitle}>ik_llama.cpp update</div>
        <div className={classes.updateToastMeta}>
          b{toast.latestBuild} available &middot; current: {typeof toast.currentBuild === "number" ? `b${toast.currentBuild}` : toast.currentBuild}
        </div>
      </div>
      <button className={classes.updateToastClose} onClick={onDismiss} aria-label="Dismiss">
        <IconX size={12} />
      </button>
    </div>
  );
}
