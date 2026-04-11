import { Stack } from "@mantine/core";
import { ToolCallCard } from "./ToolCallCard";

export const ReadTier = () => (
  <ToolCallCard
    toolCall={{
      id: "1",
      name: "read_file",
      arguments: { path: "/etc/hostname" },
      riskTier: "read",
    }}
    onApprove={(id) => console.log("Approved:", id)}
    onDeny={(id) => console.log("Denied:", id)}
  />
);

export const ExecuteTier = () => (
  <ToolCallCard
    toolCall={{
      id: "2",
      name: "exec_command",
      arguments: { command: "ls -la /home" },
      riskTier: "execute",
    }}
    onApprove={(id) => console.log("Approved:", id)}
    onDeny={(id) => console.log("Denied:", id)}
  />
);

export const DestructiveTier = () => (
  <ToolCallCard
    toolCall={{
      id: "3",
      name: "exec_command",
      arguments: { command: "rm -rf /tmp/old-builds" },
      riskTier: "destructive",
    }}
    onApprove={(id) => console.log("Approved:", id)}
    onDeny={(id) => console.log("Denied:", id)}
  />
);

export const AllTiers = () => (
  <Stack gap="xs">
    <ReadTier />
    <ToolCallCard
      toolCall={{ id: "w", name: "write_file", arguments: { path: "/tmp/test.txt", content: "hello" }, riskTier: "write" }}
      onApprove={() => {}} onDeny={() => {}}
    />
    <ExecuteTier />
    <DestructiveTier />
  </Stack>
);
