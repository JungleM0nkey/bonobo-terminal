import type { StepProps } from "../types.js";
import type { Step } from "../machine.js";

export function AuthStep(_props: StepProps<Extract<Step, { kind: "auth" }>>) {
  return <div>{/* implemented in next task */}</div>;
}
