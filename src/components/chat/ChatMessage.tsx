import { Paper, Group, Text, ThemeIcon, Box, Image, ActionIcon, CopyButton, Tooltip } from "@mantine/core";
import { IconUser, IconRefresh, IconCopy, IconCheck } from "@tabler/icons-react";
import { StreamingMarkdown } from "./StreamingMarkdown";
import { ThinkingBlock } from "./ThinkingBlock";
import { ToolCallInline } from "./ToolCallInline";
import { ToolCallGroup } from "./ToolCallGroup";
import { SourcesBlock } from "./SourcesBlock";
import { MessageSkeleton } from "./MessageSkeleton";
import type { ChatMessage as ChatMessageType, InlineToolCall } from "../../types/chat";
import type { RiskTier } from "../../types/tools";
import classes from "./ChatMessage.module.css";

function ModelIcon({ size = 14 }: { size?: number }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24">
      <g fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5">
        <path d="M9 2h3.5L14 4.5h5.13L20.5 7m1.5 7.5l-1.645 2.663h-2.477L15 22h-3.217M5 20l-1.5-2.5l1-3l-2.5-5L4 7" />
        <path d="m19.19 9.662l1.31-2.661H10l1-2l-2-3l-2.251 5H4l5 10H6l-1 3h5.5l1.252 2l5.65-9.935L18.94 14.5H22z" />
        <path d="M12 15.5L9 10h6z" />
      </g>
    </svg>
  );
}

interface PendingApprovalInfo {
  toolCall: InlineToolCall & { riskTier?: RiskTier };
  onApprove: (id: string) => void;
  onDeny: (id: string) => void;
}

interface ChatMessageProps {
  message: ChatMessageType;
  isStreaming?: boolean;
  model?: string;
  onRegenerate?: () => void;
  pendingApprovals?: PendingApprovalInfo[];
}

function formatTime(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
}

/** Group consecutive completed tool calls with the same name for compact display. */
function groupToolCalls(calls: InlineToolCall[]): (InlineToolCall | InlineToolCall[])[] {
  const result: (InlineToolCall | InlineToolCall[])[] = [];
  let i = 0;
  while (i < calls.length) {
    let j = i + 1;
    while (
      j < calls.length &&
      calls[j].name === calls[i].name &&
      calls[j].status === "done" &&
      calls[i].status === "done"
    ) {
      j++;
    }
    if (j - i >= 3) {
      result.push(calls.slice(i, j));
    } else {
      for (let k = i; k < j; k++) result.push(calls[k]);
    }
    i = j;
  }
  return result;
}

/** Extract text and image URLs from content (string or ContentPart[]) */
function extractContent(content: ChatMessageType["content"]) {
  if (content === null) return { text: null, images: [] };
  if (typeof content === "string") return { text: content, images: [] };

  let text = "";
  const images: string[] = [];
  for (const part of content) {
    if (part.type === "text") text += part.text;
    else if (part.type === "image_url") images.push(part.image_url.url);
  }
  return { text: text || null, images };
}

export function ChatMessage({ message, isStreaming = false, model, onRegenerate, pendingApprovals }: ChatMessageProps) {
  const isUser = message.role === "user";
  const isSystem = message.role === "system";
  const { text, images } = extractContent(message.content);
  const hasToolCalls = (message.inlineToolCalls?.length ?? 0) > 0;
  const hasPendingApprovals = (pendingApprovals?.length ?? 0) > 0;
  const hasAnyContent = !!text || !!message.thinking || hasToolCalls || hasPendingApprovals;

  // System messages get a compact, distinct rendering
  if (isSystem && text) {
    return (
      <Paper className={classes.root} data-role="system" radius={0} px="md" py="xs">
        <Box className={classes.systemContent}>
          <StreamingMarkdown content={text} isStreaming={false} />
        </Box>
      </Paper>
    );
  }

  return (
    <Paper className={classes.root} data-role={message.role} radius={0} p="md" pos="relative">
      {!isUser && !isStreaming && (text || onRegenerate) && (
        <Group gap={2} pos="absolute" top={8} right={8} className={classes.actions}>
          {text && (
            <CopyButton value={text}>
              {({ copied, copy }) => (
                <Tooltip label={copied ? "Copied" : "Copy"} position="top">
                  <ActionIcon variant="subtle" size="xs" color={copied ? "teal" : "gray"} onClick={copy} aria-label="Copy message">
                    {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
                  </ActionIcon>
                </Tooltip>
              )}
            </CopyButton>
          )}
          {onRegenerate && (
            <Tooltip label="Regenerate" position="top">
              <ActionIcon variant="subtle" size="xs" onClick={onRegenerate} aria-label="Regenerate response">
                <IconRefresh size={14} />
              </ActionIcon>
            </Tooltip>
          )}
        </Group>
      )}
      <Group align="flex-start" gap="xs" wrap="nowrap">
        <ThemeIcon
          size="sm"
          radius="xl"
          variant={isUser ? "filled" : "light"}
          color={isUser ? "blue" : "teal"}
          mt={1}
        >
          {isUser ? <IconUser size={12} /> : <ModelIcon size={12} />}
        </ThemeIcon>
        <Box className={classes.content} maw="100%" style={{ overflow: "hidden" }}>
          <Group gap="xs" mb={4}>
            <Text size="xs" fw={600}>
              {isUser ? "You" : "Assistant"}
            </Text>
            <Text size="xs" c="dimmed">
              {formatTime(message.timestamp)}
            </Text>
            {!isUser && model && (
              <Text size="xs" c="dimmed">
                {model}
              </Text>
            )}
            {!isUser && message.tokenStats && (
              <Text size="xs" c="dimmed">
                {message.tokenStats.totalTokens} tok · {message.tokenStats.tokensPerSecond} t/s
              </Text>
            )}
          </Group>
          {message.thinking && (
            <ThinkingBlock
              content={message.thinking}
              isStreaming={isStreaming && !text}
            />
          )}
          {(hasToolCalls || hasPendingApprovals) && (
            <Box mb={text ? "xs" : 0}>
              {groupToolCalls(message.inlineToolCalls ?? []).map((item) =>
                Array.isArray(item) ? (
                  <ToolCallGroup key={item[0].id} calls={item} />
                ) : (
                  <ToolCallInline key={item.id} toolCall={item} />
                )
              )}
              {pendingApprovals?.map((pa) => (
                <ToolCallInline
                  key={pa.toolCall.id}
                  toolCall={pa.toolCall}
                  riskTier={pa.toolCall.riskTier}
                  onApprove={pa.onApprove}
                  onDeny={pa.onDeny}
                />
              ))}
            </Box>
          )}
          {images.length > 0 && (
            <Group gap="xs" mb="xs">
              {images.map((src, i) => (
                <Image
                  key={i}
                  src={src}
                  alt="Attached image"
                  mah={200}
                  w="auto"
                  radius="sm"
                  fit="contain"
                />
              ))}
            </Group>
          )}
          {text ? (
            <StreamingMarkdown
              content={text}
              isStreaming={isStreaming && !isUser}
            />
          ) : isStreaming && !hasAnyContent ? (
            <MessageSkeleton />
          ) : !hasAnyContent ? (
            <Text c="dimmed" size="sm" fs="italic">
              (no content)
            </Text>
          ) : null}
          {!isUser && message.sources && message.sources.length > 0 && (
            <SourcesBlock sources={message.sources} />
          )}
        </Box>
      </Group>
    </Paper>
  );
}
