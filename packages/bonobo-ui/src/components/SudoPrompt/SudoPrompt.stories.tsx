import type { Story } from "@ladle/react";
import { SudoPrompt } from "./SudoPrompt";

export const Default: Story = () => (
  <SudoPrompt
    prompt={{ command: "sudo apt update && sudo apt upgrade -y" }}
    onSubmit={(pw) => console.log("Submitted:", pw)}
    onCancel={() => console.log("Cancelled")}
  />
);

export const Hidden: Story = () => (
  <SudoPrompt
    prompt={null}
    onSubmit={() => {}}
    onCancel={() => {}}
  />
);
Hidden.meta = { description: "Returns null when prompt is null" };
