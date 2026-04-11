import { useState, useEffect } from "react";
import { UnstyledButton, Collapse, Text, Group, Box, Code, Loader, Button, Badge, ActionIcon } from "@mantine/core";
import {
  IconChevronRight,
  IconCheck,
  IconX,
  IconTool,
  IconTerminal2,
  IconFileSearch,
  IconWorldSearch,
  IconFileText,
  IconPencil,
  IconDatabase,
  IconShieldCheck,
  IconShieldExclamation,
  IconClock,
} from "@tabler/icons-react";
import type { InlineToolCall } from "../../types/tools";
import type { RiskTier } from "../../types/tools";
import { ToolResultRenderer } from "../ToolResults/ToolResultRenderer";
import { PathChip } from "../PathChip";
import classes from "./ToolCallInline.module.css";

const toolIcons: Record<string, typeof IconTool> = {
  run_command: IconTerminal2,
  bash: IconTerminal2,
  execute_command: IconTerminal2,
  exec_command: IconTerminal2,
  find_files: IconFileSearch,
  list_files: IconFileSearch,
  read_file: IconFileText,
  write_file: IconPencil,
  edit_file: IconPencil,
  search_files: IconFileSearch,
  search_code: IconFileSearch,
  query_url: IconWorldSearch,
  web_scrape: IconWorldSearch,
  web_crawl: IconWorldSearch,
  memory_store: IconDatabase,
  memory_query: IconDatabase,
  search_memory: IconDatabase,
  save_memory: IconDatabase,
};

function getToolIcon(name: string) {
  return toolIcons[name] ?? IconTool;
}

/** Returns either a plain string label or a PathChip for file-related tools */
function ToolCallLabel({ name, args, prefix }: { name: string; args: Record<string, unknown>; prefix?: string }) {
  switch (name) {
    case "run_command":
    case "bash":
    case "execute_command":
    case "exec_command": {
      const cmd = (args.command ?? args.cmd ?? "") as string;
      const label = cmd.length > 60 ? cmd.slice(0, 60) + "..." : cmd || name;
      return <>{prefix}{label}</>;
    }
    case "read_file":
    case "write_file":
    case "edit_file": {
      const path = (args.path ?? args.file ?? "") as string;
      if (!path) return <>{prefix}{name}</>;
      return <>{prefix}<PathChip path={path} /></>;
    }
    case "find_files":
    case "list_files": {
      const dir = (args.path ?? args.directory ?? args.pattern ?? "") as string;
      if (!dir) return <>{prefix}{name}</>;
      return <>{prefix}<PathChip path={dir} full /></>;
    }
    case "search_code":
    case "search_files": {
      const pattern = (args.pattern ?? args.query ?? "") as string;
      return <>{prefix}{pattern ? `Search: ${pattern}` : name}</>;
    }
    case "query_url": {
      const question = (args.question ?? "") as string;
      return <>{prefix}{question ? `Q: ${question}` : name}</>;
    }
    case "web_scrape": {
      const url = (args.url ?? "") as string;
      try {
        const hostname = new URL(url).hostname.replace(/^www\./, "");
        return <>{prefix}Scrape: {hostname}</>;
      } catch {
        return <>{prefix}{url || name}</>;
      }
    }
    case "web_crawl": {
      const url = (args.url ?? "") as string;
      try {
        const hostname = new URL(url).hostname.replace(/^www\./, "");
        return <>{prefix}Crawl: {hostname}</>;
      } catch {
        return <>{prefix}{url || name}</>;
      }
    }
    default:
      return <>{prefix}{name}</>;
  }
}

const riskColors: Record<string, string> = {
  read: "teal",
  write: "yellow",
  execute: "orange",
  destructive: "red",
};

export interface ToolCallInlineProps {
  toolCall: InlineToolCall;
  riskTier?: RiskTier;
  approvalIndex?: number;
  approvalTotal?: number;
  onApprove?: (id: string) => void;
  onDeny?: (id: string) => void;
  /** Auth token for media endpoints (e.g., video playback). */
  authToken?: string;
}

const EXEC_TOOLS = new Set(["exec_command", "run_command", "bash", "execute_command"]);

export function ToolCallInline({ toolCall, riskTier, approvalIndex, approvalTotal, onApprove, onDeny, authToken }: ToolCallInlineProps) {
  const isExecCommand = EXEC_TOOLS.has(toolCall.name);
  const Icon = getToolIcon(toolCall.name);
  const isPending = toolCall.status === "pending";
  const isRunning = toolCall.status === "running";
  const isDone = toolCall.status === "done";
  const isError = toolCall.status === "error";

  // Auto-expand exec_command results when they complete
  const [opened, setOpened] = useState(
    isPending || (isExecCommand && (isDone || isError))
  );

  useEffect(() => {
    if (isExecCommand && (isDone || isError)) {
      setOpened(true);
    }
  }, [toolCall.status, isExecCommand, isDone, isError]);

  const resultText = toolCall.result ?? toolCall.error ?? "";

  const StatusIcon = isPending ? IconClock : isRunning ? null : isDone ? IconCheck : IconX;
  const statusColor = isPending ? "yellow" : isRunning ? "cyan" : isDone ? "teal" : "red";

  return (
    <Box className={classes.root} data-status={toolCall.status}>
      <UnstyledButton
        onClick={() => setOpened((o) => !o)}
        className={classes.toggle}
      >
        <Group gap={6}>
          {isRunning ? (
            <Loader size={14} color="cyan" type="dots" />
          ) : (
            StatusIcon && <StatusIcon size={14} color={`var(--mantine-color-${statusColor}-5)`} />
          )}
          <Icon size={14} />
          <Text size="xs" fw={500} style={{ flex: 1 }} truncate component="div">
            {isRunning && toolCall.progress ? (
              <>{toolCall.progress}</>
            ) : (
              <>
                <ToolCallLabel
                  name={toolCall.name}
                  args={toolCall.arguments}
                  prefix={isPending ? "Approve: " : undefined}
                />
                {isRunning && "..."}
              </>
            )}
          </Text>
          {isPending && riskTier && (
            <Badge
              size="xs"
              color={riskColors[riskTier] ?? "orange"}
              variant="light"
              leftSection={riskTier === "destructive" ? <IconShieldExclamation size={10} /> : <IconShieldCheck size={10} />}
            >
              {riskTier}
            </Badge>
          )}
          {isPending && approvalIndex != null && approvalTotal != null && approvalTotal > 1 && (
            <Badge size="xs" color="gray" variant="light">
              {approvalIndex} of {approvalTotal}
            </Badge>
          )}
          {isPending && onApprove && (
            <ActionIcon
              size={20}
              variant="subtle"
              color="teal"
              onClick={(e: React.MouseEvent) => {
                e.stopPropagation();
                onApprove(toolCall.id);
              }}
              aria-label="Approve"
              className={classes.quickApprove}
            >
              <IconCheck size={12} />
            </ActionIcon>
          )}
          <IconChevronRight
            size={12}
            className={classes.chevron}
            data-opened={opened || undefined}
          />
        </Group>
      </UnstyledButton>
      <Collapse in={opened}>
        <Box className={classes.detail}>
          {Object.keys(toolCall.arguments).length > 0 && (
            <Box mb={4}>
              <Text size="xs" c="dimmed" mb={2}>Arguments:</Text>
              <Code block style={{ fontSize: "var(--mantine-font-size-xs)", maxHeight: 120, overflow: "auto" }}>
                {JSON.stringify(toolCall.arguments, null, 2)}
              </Code>
            </Box>
          )}
          {isPending && onDeny && (
            <Group gap="xs" mt="xs">
              <Button size="xs" color="red" variant="subtle" onClick={() => onDeny(toolCall.id)}>
                Deny
              </Button>
            </Group>
          )}
          {resultText && (
            <Box mt={4}>
              <Text size="xs" c="dimmed" mb={2}>
                {isError ? "Error:" : "Result:"}
              </Text>
              <ToolResultRenderer toolCall={toolCall} authToken={authToken} />
            </Box>
          )}
        </Box>
      </Collapse>
    </Box>
  );
}
