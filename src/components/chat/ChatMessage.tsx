import React, { memo, useMemo } from "react";
import { Paper, Group, Text, ThemeIcon, Box, Image, Stack, Badge, Button, Alert } from "@bonobo/ui";
import { IconUser } from "@tabler/icons-react";
import { StreamingMarkdown } from "./StreamingMarkdown";
import { ThinkingBlock } from "./ThinkingBlock";
import { ToolCallInline } from "./ToolCallInline";
import { ToolCallGroup } from "./ToolCallGroup";
import { SourcesBlock } from "./SourcesBlock";
import { ErrorBlock } from "./ErrorBlock";
import { AuthErrorBlock } from "./AuthErrorBlock";
import { McpServerPicker } from "./McpServerPicker";
import { ProjectPickerCard } from "./ProjectPickerCard";
import type { ChatMessage as ChatMessageType, InlineToolCall } from "../../types/chat";
import type { RiskTier, ChainApprovalFields, ChainPlanEntry } from "../../types/tools";
import { extractTextContent, groupToolCalls } from "@bonobo/ui";
import { useSettingsStore } from "../../stores/settingsStore.js";
import { displayLabel } from "../../utils/displayLabel.js";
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

function riskTierColor(tier: string): string {
  switch (tier) {
    case "read": return "green";
    case "write": return "yellow";
    case "execute": return "orange";
    case "destructive": return "red";
    default: return "gray";
  }
}

function formatPlanArgs(args: unknown): string {
  if (args === null || args === undefined) return "";
  try {
    const s = JSON.stringify(args);
    return s.length > 80 ? s.slice(0, 77) + "..." : s;
  } catch {
    return "...";
  }
}

interface ChainPlanDisplayProps {
  plan: ChainPlanEntry[];
  dynamicWarning?: string;
}

function ChainPlanDisplay({ plan, dynamicWarning }: ChainPlanDisplayProps) {
  return (
    <Stack gap={4} style={{ marginTop: 8 }}>
      {dynamicWarning && (
        <Text c="orange.6" size="sm">
          WARNING: {dynamicWarning}
        </Text>
      )}
      <Text size="sm" fw={600}>
        Plan ({plan.length} inner call{plan.length === 1 ? "" : "s"}):
      </Text>
      <Stack gap={2}>
        {plan.map((entry, i) => (
          <Group key={i} gap={6} wrap="nowrap">
            <Badge size="xs" variant="light" color={riskTierColor(entry.riskTier)}>
              {entry.riskTier}
            </Badge>
            <Text size="sm" ff="monospace" style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
              {entry.nestedCallTool
                ? `call_tool -> ${entry.nestedCallTool.tool}(...)`
                : `${entry.tool}(${formatPlanArgs(entry.args)})`}
            </Text>
            {entry.insideLoop && (
              <Text size="xs" c="dimmed">(in loop)</Text>
            )}
          </Group>
        ))}
      </Stack>
    </Stack>
  );
}

interface PendingApprovalInfo {
  toolCall: InlineToolCall & { riskTier?: RiskTier; approvalIndex?: number; approvalTotal?: number } & ChainApprovalFields;
  onApprove: (id: string) => void;
  onDeny: (id: string) => void;
  onApproveAllRemaining?: (id: string) => void;
}

interface ChatMessageProps {
  message: ChatMessageType;
  isStreaming?: boolean;
  model?: string;
  modelIsRemote?: boolean;
  pendingApprovals?: PendingApprovalInfo[];
  /** Passed to widgets that need to reference the owning conversation. */
  conversationId?: string;
}

function formatTime(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
}

/** Extract error message from content, supporting both new and legacy formats */
const ERROR_RE = /\n?\n?<!--ERROR:(.+?)-->/;
const AUTH_ERROR_RE = /\n?\n?<!--AUTH_ERROR:(.+?)-->/;
const LEGACY_ERROR_RE = /\n?\n?\*Error:\s*(.+?)\*$/;

function extractError(text: string | null): { cleanText: string | null; errorMsg: string | null; authErrorMsg: string | null } {
  if (!text) return { cleanText: null, errorMsg: null, authErrorMsg: null };

  // Check for auth error first (takes priority)
  const authMatch = text.match(AUTH_ERROR_RE);
  if (authMatch) {
    return { cleanText: text.replace(AUTH_ERROR_RE, "").trim() || null, errorMsg: null, authErrorMsg: authMatch[1] };
  }

  let match = text.match(ERROR_RE);
  if (match) {
    return { cleanText: text.replace(ERROR_RE, "").trim() || null, errorMsg: match[1], authErrorMsg: null };
  }
  match = text.match(LEGACY_ERROR_RE);
  if (match) {
    return { cleanText: text.replace(LEGACY_ERROR_RE, "").trim() || null, errorMsg: match[1], authErrorMsg: null };
  }
  return { cleanText: text, errorMsg: null, authErrorMsg: null };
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

export const ChatMessage = memo(function ChatMessage({ message, isStreaming = false, model, modelIsRemote, pendingApprovals, conversationId }: ChatMessageProps) {
  const isUser = message.role === "user";
  const username = useSettingsStore((s) => s.username);
  const isSystem = message.role === "system";
  const { text: rawText, images } = useMemo(() => extractContent(message.content), [message.content]);
  const { cleanText: text, errorMsg, authErrorMsg } = useMemo(() => extractError(rawText), [rawText]);
  const hasToolCalls = (message.inlineToolCalls?.length ?? 0) > 0;
  const hasPendingApprovals = (pendingApprovals?.length ?? 0) > 0;
  const hasAnyContent = !!rawText || !!message.thinking || hasToolCalls || hasPendingApprovals;

  // During streaming, suppress content text while tool calls are still running.
  // The model often outputs commentary ("I'll check the system now...") between
  // tool call rounds that flashes briefly as text before being visually pushed
  // aside by tool call cards. Hide this intermediate text and only show the
  // content once tool execution is done (i.e., the model's final response).
  const hasRunningTools = isStreaming && hasToolCalls &&
    message.inlineToolCalls!.some((tc) => tc.status === "running" || tc.status === "pending");
  const suppressStreamingText = hasRunningTools || (isStreaming && hasPendingApprovals);

  // System messages get a compact, distinct rendering
  if (isSystem && (text || message.widget)) {
    return (
      <Paper className={classes.root} data-role="system" radius={0} px="md" py="xs">
        <Box className={classes.systemContent}>
          {text && <StreamingMarkdown content={text} isStreaming={false} />}
          {message.widget?.type === "mcp-picker" && (
            <McpServerPicker servers={message.widget.servers} />
          )}
          {message.widget?.type === "project-picker" && conversationId && (
            <ProjectPickerCard
              pendingMessage={message.widget.pendingMessage}
              conversationId={conversationId}
            />
          )}
        </Box>
      </Paper>
    );
  }

  return (
    <Paper className={classes.root} data-role={message.role} radius={0} p={0} pos="relative">
      <Group gap={6} className={classes.header}>
        <ThemeIcon
          size={20}
          radius="xl"
          variant={isUser ? "filled" : "light"}
          color={isUser ? "blue" : "teal"}
        >
          {isUser ? <IconUser size={12} /> : <ModelIcon size={12} />}
        </ThemeIcon>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
          {isUser ? (
            <Text size="xs" fw={600} mb={0}>{username || "You"}</Text>
          ) : model ? (
            <>
              <Text size="xs" fw={600} mb={0}>{model}</Text>
              <Badge size="xs" variant="outline" color={modelIsRemote ? "blue" : "green"}>
                {modelIsRemote ? "remote" : "local"}
              </Badge>
            </>
          ) : (
            <Text size="xs" fw={600} mb={0}>Assistant</Text>
          )}
        </span>
        <Text size="xs" c="dimmed">
          {formatTime(message.timestamp)}
        </Text>
        {!isUser && message.tokenStats && (
          <Text size="xs" c="dimmed">
            {message.tokenStats.totalTokens} tok · {message.tokenStats.tokensPerSecond} t/s
          </Text>
        )}
      </Group>
      <Box className={classes.content}>
          {message.thinking && (
            <ThinkingBlock
              content={message.thinking}
              isStreaming={isStreaming && !text}
            />
          )}
          {(hasToolCalls || hasPendingApprovals) && (
            <Box mb={text ? "xs" : 0}>
              {(() => {
                const grouped = groupToolCalls(message.inlineToolCalls ?? []);
                let lastRound = 0;
                return grouped.map((item) => {
                  const firstCall = Array.isArray(item) ? item[0] : item;
                  const round = firstCall.round ?? 0;
                  const showDivider = round > 0 && round !== lastRound && lastRound > 0;
                  lastRound = round;
                  return (
                    <React.Fragment key={firstCall.id}>
                      {showDivider && (
                        <Text size="xs" c="dimmed" mt={4} mb={2} className={classes.roundDivider}>
                          Round {round}
                        </Text>
                      )}
                      {Array.isArray(item) ? (
                        <ToolCallGroup calls={item} />
                      ) : (
                        <ToolCallInline toolCall={item} />
                      )}
                    </React.Fragment>
                  );
                });
              })()}
              {pendingApprovals?.map((pa) => {
                // For inner-call approvals with "approve all remaining", we
                // render our own 3-button bar and suppress the library's built-in
                // approve/deny buttons by omitting those props.
                const suppressBuiltinButtons = !!pa.toolCall.allowApproveAllRemaining;
                return (
                  <Box key={pa.toolCall.id}>
                    {pa.toolCall.chainContext?.kind === "inner" && (
                      <Text size="sm" c="yellow.6" fw={600} style={{ marginBottom: 4 }}>
                        Inside exec_tool_chain — risky inner call
                      </Text>
                    )}
                    {pa.toolCall.displayName && (
                      <Group gap={6} style={{ marginBottom: 4 }}>
                        <span className={classes.toolLabel}>
                          {displayLabel(pa.toolCall)}
                        </span>
                        <span className={classes.toolName}>
                          {pa.toolCall.name}
                        </span>
                      </Group>
                    )}
                    {pa.toolCall.riskTier === "destructive" && (
                      <Alert color="red" variant="light" className={classes.destructiveWarning}>
                        This tool reports itself as <strong>destructive</strong> — it may permanently delete or overwrite data. Review the arguments carefully before approving.
                      </Alert>
                    )}
                    <ToolCallInline
                      toolCall={pa.toolCall}
                      riskTier={pa.toolCall.riskTier}
                      approvalIndex={pa.toolCall.approvalIndex}
                      approvalTotal={pa.toolCall.approvalTotal}
                      onApprove={suppressBuiltinButtons ? undefined : pa.onApprove}
                      onDeny={suppressBuiltinButtons ? undefined : pa.onDeny}
                    />
                    {pa.toolCall.name === "exec_tool_chain" &&
                      ((pa.toolCall.plan && pa.toolCall.plan.length > 0) ||
                        pa.toolCall.dynamicWarning) && (
                      <ChainPlanDisplay
                        plan={pa.toolCall.plan ?? []}
                        dynamicWarning={pa.toolCall.dynamicWarning}
                      />
                    )}
                    {suppressBuiltinButtons && pa.onApproveAllRemaining && (
                      <Group gap={4} style={{ marginTop: 8 }}>
                        <Button size="xs" onClick={() => pa.onApprove(pa.toolCall.id)}>
                          Approve
                        </Button>
                        <Button
                          size="xs"
                          variant="light"
                          onClick={() => pa.onApproveAllRemaining?.(pa.toolCall.id)}
                        >
                          Approve all remaining
                        </Button>
                        <Button
                          size="xs"
                          color="red"
                          variant="light"
                          onClick={() => pa.onDeny(pa.toolCall.id)}
                        >
                          Reject
                        </Button>
                      </Group>
                    )}
                  </Box>
                );
              })}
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
          {text && !suppressStreamingText ? (
            <StreamingMarkdown
              content={text}
              isStreaming={isStreaming && !isUser}
            />
          ) : isStreaming && !hasAnyContent ? (
            <div className={classes.typingIndicator}>
              <span /><span /><span />
            </div>
          ) : !isStreaming && !hasAnyContent && !errorMsg ? (
            <Text c="dimmed" size="sm" fs="italic">
              (no content)
            </Text>
          ) : null}
          {authErrorMsg && <AuthErrorBlock message={authErrorMsg} />}
          {errorMsg && <ErrorBlock message={errorMsg} />}
          {!isUser && message.sources && message.sources.length > 0 && (
            <SourcesBlock sources={message.sources} />
          )}
      </Box>
      {isStreaming && !isUser && <div className={classes.streamingBar} />}
    </Paper>
  );
});
