import { memo, useMemo } from "react";
import { Paper, Group, Text, Box, Image, Stack, Badge, Button } from "@bonobo/ui";
import { IconCpu, IconCloud } from "@tabler/icons-react";
import { ModelAvatar } from "../../shared/ModelAvatar.js";
import { UserAvatar } from "../../shared/userAvatars/userAvatars.js";
import { useUIStore } from "../../../stores/uiStore.js";
import { useModelsStore } from "../../../stores/modelsStore.js";
import { StreamingMarkdown } from "./StreamingMarkdown";
import { MarkdownToc } from "@bonobo/ui";
import { ThinkingBlock } from "../blocks/ThinkingBlock";
import { ToolCallInline } from "../blocks/ToolCallInline";
import { ToolCallGroup } from "../blocks/ToolCallGroup";
import { SourcesBlock } from "../blocks/SourcesBlock";
import { ContinueTaskBanner } from "./ContinueTaskBanner";
import { ErrorBlock } from "../blocks/ErrorBlock";
import { AuthErrorBlock } from "../blocks/AuthErrorBlock";
import { McpServerPicker } from "../blocks/McpServerPicker";
import { ProjectPickerCard } from "../blocks/ProjectPickerCard";
import type { ChatMessage as ChatMessageType, InlineToolCall } from "../../../types/chat";
import type { RiskTier, ChainApprovalFields, ChainPlanEntry } from "../../../types/tools";
import { extractTextContent, groupToolCalls } from "@bonobo/ui";
import { useSettingsStore } from "../../../stores/settingsStore.js";
import { displayLabel } from "../../../utils/displayLabel.js";
import classes from "./ChatMessage.module.css";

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
    <div style={{ marginTop: 8 }}>
      {dynamicWarning && (
        <Text c="orange.6" size="sm" style={{ marginBottom: 6 }}>
          WARNING: {dynamicWarning}
        </Text>
      )}
      <div className={classes.toolRoundLabel}>
        Plan ({plan.length} inner call{plan.length === 1 ? "" : "s"})
      </div>
      {/* Slim branch anchor for single-line plan rows — overrides the default
          14px anchor (which assumes a 28px row header) so the ├── stub lands
          on the row's text mid-line instead of below it. */}
      <div
        className={classes.toolList}
        style={{ "--tree-branch-anchor-y": "10px" } as React.CSSProperties}
      >
        {plan.map((entry, i) => (
          <div key={i} className={classes.toolRow}>
            <Group gap={6} wrap="nowrap">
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
          </div>
        ))}
      </div>
    </div>
  );
}

interface PendingApprovalInfo {
  toolCall: InlineToolCall & { riskTier?: RiskTier; approvalIndex?: number; approvalTotal?: number } & ChainApprovalFields;
  onApprove: (id: string) => void;
  onDeny: (id: string) => void;
  onApproveAllRemaining?: (id: string) => void;
  /** Approve this call + every non-destructive subsequent call until the
   *  user types again. The backend gate also enforces the destructive
   *  carve-out, so this is purely a UX accelerator. */
  onApproveAllTurn?: (id: string) => void;
}

interface ChatMessageProps {
  message: ChatMessageType;
  isStreaming?: boolean;
  model?: string;
  modelIsRemote?: boolean;
  /** HF repoId resolved from the active preset's modelPath (when installed
   *  from the model portal). When set, the model name is rendered as a
   *  clickable link that opens `<ModelDetailWindow>` for this repo. */
  modelRepoId?: string;
  pendingApprovals?: PendingApprovalInfo[];
  /** F5: true only for the latest assistant message in the list. Gates
   *  the Continue-CTA banner so it doesn't stack on every prior
   *  budget-hit turn — only the most recent banner is actionable. */
  isLastAssistantMessage?: boolean;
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

interface ProseBlockProps {
  text: string;
  isUser: boolean;
  isStreaming: boolean;
}

function ProseBlock({ text, isUser, isStreaming }: ProseBlockProps) {
  return (
    <div data-md-prose={!isUser ? "" : undefined}>
      {!isUser && !isStreaming && <MarkdownToc content={text} />}
      <StreamingMarkdown
        content={text}
        isStreaming={isStreaming && !isUser}
      />
    </div>
  );
}

export const ChatMessage = memo(function ChatMessage({ message, isStreaming = false, model, modelIsRemote, modelRepoId, pendingApprovals, isLastAssistantMessage = false, conversationId }: ChatMessageProps) {
  const isUser = message.role === "user";
  const username = useSettingsStore((s) => s.username);
  const userAvatarId = useSettingsStore((s) => s.userAvatarId);
  const openUserAvatarPicker = useUIStore((s) => s.openUserAvatarPicker);
  const presetAvatarAuthor = useUIStore((s) => s.presetAvatarAuthor);
  const openModelDetail = useModelsStore((s) => s.openModelDetail);

  // Prefer the model snapshot captured on the message itself so the header
  // stays stable when the user switches presets. Fall back to current props
  // for legacy messages persisted before this snapshot existed.
  const effectiveModel = message.model ?? model;
  const effectiveModelIsRemote = message.modelIsRemote ?? modelIsRemote;
  const effectiveModelRepoId = message.modelRepoId ?? modelRepoId;
  const effectiveAvatarAuthor = message.modelAvatarAuthor ?? presetAvatarAuthor;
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
      <Group gap={6} className={classes.header} wrap="nowrap" align="center">
        {isUser ? (
          <UserAvatar avatarId={userAvatarId} size={32} onClick={openUserAvatarPicker} />
        ) : (
          <ModelAvatar
            avatarAuthor={effectiveAvatarAuthor}
            presetLabel={effectiveModel}
            size={32}
          />
        )}
        <Stack gap={0} className={classes.headerNameBlock}>
          <Group gap={6} wrap="nowrap" align="center">
            {isUser ? (
              <Text size="xs" fw={600} mb={0}>{username || "You"}</Text>
            ) : effectiveModel ? (
              effectiveModelRepoId ? (
                <button
                  type="button"
                  className={classes.modelNameClickable}
                  onClick={() => openModelDetail(effectiveModelRepoId)}
                  title="Show model details"
                >
                  {effectiveModel}
                </button>
              ) : (
                <Text size="xs" fw={600} mb={0}>{effectiveModel}</Text>
              )
            ) : (
              <Text size="xs" fw={600} mb={0}>Assistant</Text>
            )}
            <Text size="xs" c="dimmed">
              {formatTime(message.timestamp)}
            </Text>
          </Group>
          {!isUser && effectiveModel && (
            <Text c="dimmed" className={classes.headerSubLabel}>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>
                {effectiveModelIsRemote ? <IconCloud size={10} /> : <IconCpu size={10} />}
                {effectiveModelIsRemote ? "remote" : "local"}
              </span>
            </Text>
          )}
        </Stack>
        {!isUser && message.tokenStats && (
          <Text size="xs" c="dimmed" style={{ marginLeft: "auto" }}>
            {message.tokenStats.totalTokens} tok · {message.tokenStats.tokensPerSecond} t/s
            {typeof message.stepCount === "number" && message.stepCount > 0 ? ` · ${message.stepCount} steps` : ""}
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
              {hasToolCalls && (() => {
                const grouped = groupToolCalls(message.inlineToolCalls ?? []);
                // Bucket tool calls (and pre-grouped multi-call items) by
                // their `round` number so each round renders as its own
                // tree-branch section. Preserves the order returned by
                // `groupToolCalls`; rounds appear in ascending order.
                const roundOrder: number[] = [];
                const byRound = new Map<number, typeof grouped>();
                for (const item of grouped) {
                  const firstCall = Array.isArray(item) ? item[0] : item;
                  const round = firstCall.round ?? 0;
                  if (!byRound.has(round)) {
                    byRound.set(round, []);
                    roundOrder.push(round);
                  }
                  byRound.get(round)!.push(item);
                }
                const showRoundLabel = roundOrder.length > 1;
                return roundOrder.map((round) => {
                  const items = byRound.get(round)!;
                  return (
                    <div key={`round-${round}`} className={classes.toolRound}>
                      {showRoundLabel && (
                        <div className={classes.toolRoundLabel}>Round {round}</div>
                      )}
                      <div className={classes.toolList}>
                        {items.map((item) => {
                          const firstCall = Array.isArray(item) ? item[0] : item;
                          return (
                            <div key={firstCall.id} className={classes.toolRow}>
                              {Array.isArray(item) ? (
                                <ToolCallGroup calls={item} />
                              ) : (
                                <ToolCallInline toolCall={item} conversationId={conversationId} />
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                });
              })()}
              {hasPendingApprovals && (
                <div className={classes.toolList}>
                  {pendingApprovals!.map((pa) => {
                    // When the backend hints that the user can bulk-approve
                    // (chain inner-call OR turn-scoped), we render our own
                    // button bar and suppress the library's built-in
                    // approve/deny buttons so they aren't duplicated.
                    const showApproveAllRemaining = !!pa.toolCall.allowApproveAllRemaining;
                    const showApproveAllTurn =
                      !!pa.toolCall.allowApproveAllTurn && !!pa.onApproveAllTurn;
                    const suppressBuiltinButtons = showApproveAllRemaining || showApproveAllTurn;
                    return (
                      <div key={pa.toolCall.id} className={classes.toolRow}>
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
                    {suppressBuiltinButtons && (
                      <Group gap={4} style={{ marginTop: 8 }}>
                        <Button size="xs" onClick={() => pa.onApprove(pa.toolCall.id)}>
                          Approve
                        </Button>
                        {showApproveAllRemaining && pa.onApproveAllRemaining && (
                          <Button
                            size="xs"
                            variant="light"
                            onClick={() => pa.onApproveAllRemaining?.(pa.toolCall.id)}
                          >
                            Approve all remaining
                          </Button>
                        )}
                        {showApproveAllTurn && (
                          <Button
                            size="xs"
                            variant="light"
                            onClick={() => pa.onApproveAllTurn?.(pa.toolCall.id)}
                            title="Auto-approve every non-destructive tool call until your next message"
                          >
                            Approve all (this turn)
                          </Button>
                        )}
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
                      </div>
                    );
                  })}
                </div>
              )}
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
            <ProseBlock
              text={text}
              isUser={isUser}
              isStreaming={isStreaming}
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
          {!isUser && !isStreaming && message.maxRoundsHit && conversationId && isLastAssistantMessage && (
            <ContinueTaskBanner
              conversationId={conversationId}
              payload={message.maxRoundsHit}
            />
          )}
      </Box>
      {isStreaming && !isUser && <div className={classes.streamingBar} />}
    </Paper>
  );
});
