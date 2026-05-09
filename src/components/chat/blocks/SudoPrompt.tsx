import { SudoPrompt as BaseSudoPrompt } from "@bonobo/ui";
import { useToolStore } from "../../../stores/toolStore.js";

export function SudoPrompt() {
  const sudoPrompt = useToolStore((s) => s.sudoPrompt);
  return (
    <BaseSudoPrompt
      prompt={sudoPrompt}
      onSubmit={(pw) => sudoPrompt?.resolve(pw)}
      onCancel={() => sudoPrompt?.resolve(null)}
    />
  );
}
