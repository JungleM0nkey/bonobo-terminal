import { Paper, Group, Text, Button, Code, Badge, Stack } from "@mantine/core";
import { IconShield, IconShieldCheck, IconShieldExclamation } from "@tabler/icons-react";
import type { ToolCall } from "../../types/tools";
import classes from "./ToolCallCard.module.css";

export interface ToolCallCardProps {
  toolCall: ToolCall;
  onApprove: (id: string) => void;
  onDeny: (id: string) => void;
}

const riskColors: Record<string, string> = {
  read: "teal",
  write: "yellow",
  execute: "orange",
  destructive: "red",
};

const RiskIcon = ({ tier }: { tier?: string }) => {
  switch (tier) {
    case "read":
      return <IconShieldCheck size={14} />;
    case "destructive":
      return <IconShieldExclamation size={14} />;
    default:
      return <IconShield size={14} />;
  }
};

export function ToolCallCard({ toolCall, onApprove, onDeny }: ToolCallCardProps) {
  const color = riskColors[toolCall.riskTier ?? "execute"] ?? "orange";
  const argsStr = JSON.stringify(toolCall.arguments, null, 2);

  return (
    <Paper withBorder radius="sm" p="sm" className={classes.root}>
      <Stack gap="xs">
        <Group justify="space-between">
          <Group gap="xs">
            <Text size="sm" fw={600}>
              {toolCall.name}
            </Text>
            {toolCall.riskTier && (
              <Badge
                size="xs"
                color={color}
                variant="light"
                leftSection={<RiskIcon tier={toolCall.riskTier} />}
              >
                {toolCall.riskTier}
              </Badge>
            )}
          </Group>
        </Group>

        <Code block className={classes.args}>
          {argsStr}
        </Code>

        <Group gap="xs">
          <Button
            size="xs"
            color="teal"
            variant="light"
            onClick={() => onApprove(toolCall.id)}
          >
            Approve
          </Button>
          <Button
            size="xs"
            color="red"
            variant="subtle"
            onClick={() => onDeny(toolCall.id)}
          >
            Deny
          </Button>
        </Group>
      </Stack>
    </Paper>
  );
}
