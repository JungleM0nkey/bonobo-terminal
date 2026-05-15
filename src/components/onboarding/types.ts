import type { OnboardingMode, OnboardingAction, Step } from "./machine.js";

export interface StepProps<S extends Step> {
  state: S;
  mode: OnboardingMode;
  dispatch: (action: OnboardingAction) => void;
  onClose: () => void;
}

export type StepComponent<K extends Step["kind"]> = React.FC<
  StepProps<Extract<Step, { kind: K }>>
>;
