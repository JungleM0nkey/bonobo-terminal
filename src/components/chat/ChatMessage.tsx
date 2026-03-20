import { Paper, Group, Text, ThemeIcon, Box, Image } from "@mantine/core";
import { IconUser } from "@tabler/icons-react";
import { StreamingMarkdown } from "./StreamingMarkdown";
import { ThinkingBlock } from "./ThinkingBlock";
import { ToolCallInline } from "./ToolCallInline";
import { ToolCallGroup } from "./ToolCallGroup";
import { SourcesBlock } from "./SourcesBlock";
import { MessageSkeleton } from "./MessageSkeleton";
import { ErrorBlock } from "./ErrorBlock";
import { McpServerPicker } from "./McpServerPicker";
import type { ChatMessage as ChatMessageType, InlineToolCall } from "../../types/chat";
import type { RiskTier } from "../../types/tools";
import { extractTextContent } from "../../utils/content";
import { groupToolCalls } from "../../utils/groupToolCalls";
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
  toolCall: InlineToolCall & { riskTier?: RiskTier; approvalIndex?: number; approvalTotal?: number };
  onApprove: (id: string) => void;
  onDeny: (id: string) => void;
}

interface ChatMessageProps {
  message: ChatMessageType;
  isStreaming?: boolean;
  model?: string;
  pendingApprovals?: PendingApprovalInfo[];
}

function formatTime(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
}

/** Extract error message from content, supporting both new and legacy formats */
const ERROR_RE = /\n?\n?<!--ERROR:(.+?)-->/;
const LEGACY_ERROR_RE = /\n?\n?\*Error:\s*(.+?)\*$/;

function extractError(text: string | null): { cleanText: string | null; errorMsg: string | null } {
  if (!text) return { cleanText: null, errorMsg: null };
  let match = text.match(ERROR_RE);
  if (match) {
    return { cleanText: text.replace(ERROR_RE, "").trim() || null, errorMsg: match[1] };
  }
  match = text.match(LEGACY_ERROR_RE);
  if (match) {
    return { cleanText: text.replace(LEGACY_ERROR_RE, "").trim() || null, errorMsg: match[1] };
  }
  return { cleanText: text, errorMsg: null };
}

/** Extract text and image URLs from content (string or ContentPart[]) */
function extractContent(content: ChatMessageType["content"]) {
  if (content === null) return { text: null, images: [] as string[] };
  if (typeof content === "string") return { text: content, images: [] as string[] };

  const text = extractTextContent(content);
  const images: string[] = [];
  for (const part of content) {
    if (part.type === "image_url") images.push(part.image_url.url);
  }
  return { text: text || null, images };
}

export function ChatMessage({ message, isStreaming = false, model, pendingApprovals }: ChatMessageProps) {
  const isUser = message.role === "user";
  const isSystem = message.role === "system";
  const { text: rawText, images } = extractContent(message.content);
  const { cleanText: text, errorMsg } = extractError(rawText);
  const hasToolCalls = (message.inlineToolCalls?.length ?? 0) > 0;
  const hasPendingApprovals = (pendingApprovals?.length ?? 0) > 0;
  const hasAnyContent = !!rawText || !!message.thinking || hasToolCalls || hasPendingApprovals;

  // System messages get a compact, distinct rendering
  if (isSystem && (text || message.widget)) {
    return (
      <Paper className={classes.root} data-role="system" radius={0} px="md" py="xs">
        <Box className={classes.systemContent}>
          {text && <StreamingMarkdown content={text} isStreaming={false} />}
          {message.widget?.type === "mcp-picker" && (
            <McpServerPicker servers={message.widget.servers} />
          )}
        </Box>
      </Paper>
    );
  }

  return (
    <Paper className={classes.root} data-role={message.role} radius={0} p="md" pos="relative">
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
        <Box className={classes.content} maw="100%">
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
                  approvalIndex={pa.toolCall.approvalIndex}
                  approvalTotal={pa.toolCall.approvalTotal}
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
          ) : !hasAnyContent && !errorMsg ? (
            <Text c="dimmed" size="sm" fs="italic">
              (no content)
            </Text>
          ) : null}
          {errorMsg && <ErrorBlock message={errorMsg} />}
          {isStreaming && !isUser && hasAnyContent && (
            <Box mt={4}>
              <MessageSkeleton />
            </Box>
          )}
          {!isUser && message.sources && message.sources.length > 0 && (
            <SourcesBlock sources={message.sources} />
          )}
        </Box>
      </Group>
    </Paper>
  );
}
