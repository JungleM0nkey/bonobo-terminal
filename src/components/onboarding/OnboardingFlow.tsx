import { IconX } from "@tabler/icons-react";
import { Button } from "@bonobo/ui";
import type { OnboardingState, OnboardingAction } from "./machine.js";
import { AuthStep } from "./steps/AuthStep.js";
import { WelcomeStep } from "./steps/WelcomeStep.js";
import { IdentityStep } from "./steps/IdentityStep.js";
import { DiscoverStep } from "./steps/DiscoverStep.js";
import { BindStep } from "./steps/BindStep.js";
import { ModelsStep } from "./steps/ModelsStep.js";
import { DoneStep } from "./steps/DoneStep.js";
import classes from "./OnboardingFlow.module.css";

interface OnboardingFlowProps {
  state: OnboardingState;
  dispatch: (action: OnboardingAction) => void;
  onClose: () => void;
}

const STEPS_WITH_SKIP = new Set(["identity", "discover", "bind", "models"]);

const STEP_LABELS: Record<string, string> = {
  auth: "Authentication",
  welcome: "Welcome",
  identity: "Host",
  discover: "Services",
  bind: "Capabilities",
  models: "Models",
  done: "Done",
};

export function OnboardingFlow({ state, dispatch, onClose }: OnboardingFlowProps) {
  const showSkip = STEPS_WITH_SKIP.has(state.step.kind);

  return (
    <div className={classes.root}>
      <header className={classes.header}>
        {state.step.kind !== "welcome" && (
          <span className={classes.stepLabel}>{STEP_LABELS[state.step.kind] ?? state.step.kind}</span>
        )}
        <div className={classes.chromeActions}>
          {showSkip && (
            <Button variant="subtle" size="xs" onClick={() => dispatch({ type: "SKIP" })}>
              Skip
            </Button>
          )}
          <Button
            variant="subtle"
            size="xs"
            onClick={onClose}
            aria-label="Close"
          >
            <IconX size={14} />
          </Button>
        </div>
      </header>

      <div className={classes.body}>
        {state.step.kind === "auth" && (
          <AuthStep state={state.step} mode={state.mode} dispatch={dispatch} onClose={onClose} />
        )}
        {state.step.kind === "welcome" && (
          <WelcomeStep state={state.step} mode={state.mode} dispatch={dispatch} onClose={onClose} />
        )}
        {state.step.kind === "identity" && (
          <IdentityStep state={state.step} mode={state.mode} dispatch={dispatch} onClose={onClose} />
        )}
        {state.step.kind === "discover" && (
          <DiscoverStep state={state.step} mode={state.mode} dispatch={dispatch} onClose={onClose} />
        )}
        {state.step.kind === "bind" && (
          <BindStep state={state.step} mode={state.mode} dispatch={dispatch} onClose={onClose} />
        )}
        {state.step.kind === "models" && (
          <ModelsStep state={state.step} mode={state.mode} dispatch={dispatch} onClose={onClose} />
        )}
        {state.step.kind === "done" && (
          <DoneStep state={state.step} mode={state.mode} dispatch={dispatch} onClose={onClose} />
        )}
      </div>
    </div>
  );
}
