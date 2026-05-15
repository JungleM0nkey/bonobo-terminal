import type { StepProps } from "../types.js";
import type { Step } from "../machine.js";

export function IdentityStep(_props: StepProps<Extract<Step, { kind: "identity" }>>) {
  return <div>{/* implemented in next task */}</div>;
}
