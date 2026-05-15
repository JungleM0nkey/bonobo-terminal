import { useOnboardingMachine } from "./useOnboardingMachine.js";
import { useSettingsStore } from "../../stores/settingsStore.js";
import { OnboardingFlow } from "./OnboardingFlow.js";
import classes from "./FirstRunOverlay.module.css";

interface FirstRunOverlayProps {
  onDismiss: () => void;
}

export function FirstRunOverlay({ onDismiss }: FirstRunOverlayProps) {
  const authToken = useSettingsStore((s) => s.authToken);
  const machine = useOnboardingMachine({
    mode: "first-run",
    hasAuthToken: !!authToken,
  });

  // Auto-dismiss when reducer marks dismissed
  if (machine.state.dismissed) {
    queueMicrotask(onDismiss);
    return null;
  }

  return (
    <div
      className={classes.overlay}
      role="dialog"
      aria-modal="true"
      aria-label="First-run onboarding"
    >
      <div className={classes.panel}>
        <OnboardingFlow
          state={machine.state}
          dispatch={machine.dispatch}
          onClose={() => {
            machine.dispatch({ type: "DISMISS" });
          }}
        />
      </div>
    </div>
  );
}
