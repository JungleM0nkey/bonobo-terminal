import type { Story } from "@ladle/react";
import { McpServerPicker } from "./McpServerPicker";
import type { McpServerCardData } from "../../types";

const servers: McpServerCardData[] = [
  {
    name: "filesystem",
    url: "http://localhost:3100",
    transport: "streamable-http",
    connected: true,
    toolCount: 8,
    alreadyRegistered: false,
  },
  {
    name: "github",
    url: "http://localhost:3101",
    transport: "sse",
    connected: true,
    toolCount: 12,
    alreadyRegistered: true,
  },
  {
    name: "database",
    url: "http://localhost:3102",
    transport: "streamable-http",
    connected: false,
    toolCount: 5,
    alreadyRegistered: false,
  },
];

export const Default: Story = () => (
  <McpServerPicker
    servers={servers}
    onRegister={async (s) => {
      await new Promise((r) => setTimeout(r, 1000));
      console.log("Registered:", s.name);
    }}
  />
);

export const WithError: Story = () => (
  <McpServerPicker
    servers={servers}
    onRegister={async () => {
      await new Promise((r) => setTimeout(r, 500));
      throw new Error("Connection refused");
    }}
  />
);
