import type { Story } from "@ladle/react";
import { useState, useRef } from "react";
import { SlashCommandMenu } from "./SlashCommandMenu";
import type { SlashCommandMenuHandle } from "./SlashCommandMenu";
import type { SlashCommand } from "../../types";

const commands: SlashCommand[] = [
  { name: "model", description: "Switch the active model", usage: "/model <id>" },
  { name: "models", description: "List all available models", usage: "/models" },
  { name: "clear", description: "Clear the current chat", usage: "/clear" },
  { name: "help", description: "Show available commands", usage: "/help" },
  { name: "reset", description: "Reset all settings", usage: "/reset" },
];

export const Default: Story = () => {
  const [input, setInput] = useState("");
  const ref = useRef<SlashCommandMenuHandle>(null);

  return (
    <div style={{ position: "relative", paddingTop: 260 }}>
      <SlashCommandMenu
        ref={ref}
        input={input}
        visible={true}
        commands={commands}
        onSelect={(v) => {
          setInput(v);
          console.log("Selected:", v);
        }}
      />
      <input
        style={{ width: "100%", padding: 8, fontFamily: "monospace", background: "var(--mantine-color-dark-7)", color: "var(--mantine-color-text)", border: "var(--border-default)" }}
        value={input}
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={(e) => ref.current?.handleKeyDown(e as unknown as React.KeyboardEvent)}
        placeholder="Type a / command..."
      />
    </div>
  );
};
