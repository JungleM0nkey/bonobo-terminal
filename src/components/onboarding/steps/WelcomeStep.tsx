import type { StepProps } from "../types.js";
import type { Step } from "../machine.js";

export function WelcomeStep(_props: StepProps<Extract<Step, { kind: "welcome" }>>) {
  return <div>Welcome to Bonobo</div>;
}
