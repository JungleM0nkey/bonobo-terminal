import type { StepProps } from "../types.js";
import type { Step } from "../machine.js";

export function DiscoverStep(_props: StepProps<Extract<Step, { kind: "discover" }>>) {
  return <div>{/* implemented in next task */}</div>;
}
