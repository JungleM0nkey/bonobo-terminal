import type { StepProps } from "../types.js";
import type { Step } from "../machine.js";

export function DoneStep(_props: StepProps<Extract<Step, { kind: "done" }>>) {
  return <div>{/* implemented in next task */}</div>;
}
