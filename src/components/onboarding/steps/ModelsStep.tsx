import type { StepProps } from "../types.js";
import type { Step } from "../machine.js";

export function ModelsStep(_props: StepProps<Extract<Step, { kind: "models" }>>) {
  return <div>{/* implemented in next task */}</div>;
}
