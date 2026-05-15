import type { StepProps } from "../types.js";
import type { Step } from "../machine.js";

export function BindStep(_props: StepProps<Extract<Step, { kind: "bind" }>>) {
  return <div>{/* implemented in next task */}</div>;
}
