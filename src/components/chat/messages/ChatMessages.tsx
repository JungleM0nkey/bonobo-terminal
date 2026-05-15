import { useRef, useEffect, useCallback, useMemo, type Ref } from "react";
import { Stack } from "@bonobo/ui";
import {
  IconChevronsDown,
  IconChevronsUp,
  IconCloud,
  IconCpu,
} from "@tabler/icons-react";
import { Scrollbar } from "@bonobo/ui";
import { ChatMessage } from "./ChatMessage";
import { ModelAvatar } from "../../shared/ModelAvatar.js";
import type { ChatMessage as ChatMessageType, InlineToolCall } from "../../../types/chat";
import type { RiskTier, ChainApprovalFields } from "../../../types/tools";
import { useUIStore } from "../../../stores/uiStore.js";
import { useModelsStore } from "../../../stores/modelsStore.js";
import classes from "./ChatMessages.module.css";

interface PendingApprovalEntry {
  toolCall: InlineToolCall & { riskTier?: RiskTier; approvalIndex?: number; approvalTotal?: number } & ChainApprovalFields;
  onApprove: (id: string) => void;
  onDeny: (id: string) => void;
  onApproveAllRemaining?: (id: string) => void;
  onApproveAllTurn?: (id: string) => void;
}

interface ChatMessagesProps {
  messages: ChatMessageType[];
  streamingMessageId?: string | null;
  model?: string;
  modelIsRemote?: boolean;
  pendingApprovals?: PendingApprovalEntry[];
  /** Ref to the inner content container (for screenshot capture) */
  contentRef?: Ref<HTMLDivElement>;
  /** Passed to widgets inside messages that need to reference the conversation. */
  conversationId?: string;
}

export function ChatMessages({ messages, streamingMessageId, model, modelIsRemote, pendingApprovals, contentRef, conversationId }: ChatMessagesProps) {
  // Resolve the active preset's HF repoId once (not per-message) by matching
  // its on-disk path against the installed-models index. Empty/missing for
  // remote presets and for local presets not sourced from HF.
  const presetModelPath = useUIStore((s) => s.presetModelPath);
  const installed = useModelsStore((s) => s.installed);
  const modelRepoId = useMemo(() => {
    if (!presetModelPath) return undefined;
    return installed.find((i) => i.modelPath === presetModelPath)?.repoId;
  }, [installed, presetModelPath]);

  const viewportRef = useRef<HTMLDivElement>(null);
  const contentInnerRef = useRef<HTMLDivElement>(null);
  const userScrolledUp = useRef(false);
  const lastScrollTime = useRef(0);
  const scrollTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleScroll = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const distanceFromBottom = vp.scrollHeight - vp.scrollTop - vp.clientHeight;
    userScrolledUp.current = distanceFromBottom > 100;
  }, []);

  const scrollToTop = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    userScrolledUp.current = true;
    vp.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  const scrollToBottom = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    userScrolledUp.current = false;
    vp.scrollTo({ top: vp.scrollHeight, behavior: "smooth" });
    // After smooth scroll finishes, snap to true bottom in case content grew during animation
    const verify = () => {
      const gap = vp.scrollHeight - vp.scrollTop - vp.clientHeight;
      if (gap > 2) vp.scrollTo({ top: vp.scrollHeight, behavior: "instant" });
      vp.removeEventListener("scrollend", verify);
    };
    vp.addEventListener("scrollend", verify, { once: true });
    // Fallback for browsers without scrollend
    setTimeout(verify, 500);
  }, []);

  const approvalCount = pendingApprovals?.length ?? 0;

  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    // Force-scroll when new approvals arrive (user needs to see them)
    if (approvalCount > 0) {
      userScrolledUp.current = false;
    }
    if (userScrolledUp.current) return;

    const doScroll = () => {
      vp.scrollTo({ top: vp.scrollHeight, behavior: streamingMessageId ? "instant" : "smooth" });
      lastScrollTime.current = Date.now();
    };

    // During streaming, throttle scroll-to-bottom to at most every 150ms.
    // Approvals always scroll immediately (approvalCount check above already cleared userScrolledUp).
    if (streamingMessageId && approvalCount === 0) {
      const THROTTLE_MS = 150;
      const elapsed = Date.now() - lastScrollTime.current;
      if (elapsed >= THROTTLE_MS) {
        // Enough time passed — scroll now
        if (scrollTimeoutRef.current) {
          clearTimeout(scrollTimeoutRef.current);
          scrollTimeoutRef.current = null;
        }
        doScroll();
      } else {
        // Schedule a scroll for the remaining time (if not already scheduled)
        if (!scrollTimeoutRef.current) {
          scrollTimeoutRef.current = setTimeout(() => {
            scrollTimeoutRef.current = null;
            if (!userScrolledUp.current) {
              doScroll();
            }
          }, THROTTLE_MS - elapsed);
        }
      }
    } else {
      // Not streaming — scroll immediately as before
      if (scrollTimeoutRef.current) {
        clearTimeout(scrollTimeoutRef.current);
        scrollTimeoutRef.current = null;
      }
      doScroll();
    }
  }, [messages.length, messages[messages.length - 1]?.content, messages[messages.length - 1]?.inlineToolCalls?.length, streamingMessageId, approvalCount]);

  // Clean up pending scroll timeout on unmount
  useEffect(() => {
    return () => {
      if (scrollTimeoutRef.current) {
        clearTimeout(scrollTimeoutRef.current);
      }
    };
  }, []);

  // While any approval is pending, observe the message-list content size and
  // re-pin to the bottom on every layout change so the dialog stays fully in
  // the viewport (e.g., as the approval card renders, code highlights, plan
  // expands, or async UI grows). Disconnects the moment all approvals resolve.
  useEffect(() => {
    if (approvalCount === 0) return;
    const vp = viewportRef.current;
    const content = contentInnerRef.current;
    if (!vp || !content) return;
    const pinToBottom = () => {
      userScrolledUp.current = false;
      vp.scrollTo({ top: vp.scrollHeight, behavior: "instant" });
    };
    pinToBottom();
    const ro = new ResizeObserver(pinToBottom);
    ro.observe(content);
    return () => ro.disconnect();
  }, [approvalCount]);

  // Listen for programmatic scroll-to-bottom signals (e.g., after conversation switch)
  const scrollToBottomSeq = useUIStore((s) => s.scrollToBottomSeq);
  useEffect(() => {
    if (scrollToBottomSeq === 0) return;
    const vp = viewportRef.current;
    if (!vp) return;
    userScrolledUp.current = false;
    requestAnimationFrame(() => vp.scrollTo({ top: vp.scrollHeight, behavior: "smooth" }));
  }, [scrollToBottomSeq]);

  // Listen for scroll-to-message signals from the 3D memory graph (via store)
  const scrollToMessageIndex = useUIStore((s) => s.scrollToMessageIndex);
  const clearScrollToMessage = useUIStore((s) => s.clearScrollToMessage);
  useEffect(() => {
    if (scrollToMessageIndex == null) return;
    const index = scrollToMessageIndex;
    clearScrollToMessage();
    const vp = viewportRef.current;
    if (!vp || index < 0 || index >= messages.length) return;
    // Find the message element by its position in the stack
    const children = vp.querySelectorAll("[data-message-index]");
    const target = children[index] as HTMLElement | undefined;
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      // Brief highlight effect
      target.style.outline = "1px solid rgba(59,130,246,0.5)";
      target.style.outlineOffset = "-1px";
      setTimeout(() => {
        target.style.outline = "";
        target.style.outlineOffset = "";
      }, 2000);
    }
  }, [scrollToMessageIndex, clearScrollToMessage, messages.length]);

  if (messages.length === 0) {
    return <EmptyState model={model} modelIsRemote={modelIsRemote} />;
  }

  // Only show regenerate on the last assistant message
  let lastAssistantId: string | null = null;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === "assistant") {
      lastAssistantId = messages[i].id;
      break;
    }
  }

  return (
    <div style={{ position: "relative", height: "100%" }}>
      <Scrollbar
        viewportRef={viewportRef}
        onScroll={handleScroll}
        className={classes.chatScroll}
      >
        <div ref={contentInnerRef}>
          <Stack gap={0} ref={contentRef as any}>
            {messages.map((msg, idx) => (
              <div key={msg.id} data-message-index={idx}>
                <ChatMessage
                  message={msg}
                  isStreaming={msg.id === streamingMessageId}
                  model={model}
                  modelIsRemote={modelIsRemote}
                  modelRepoId={modelRepoId}
                  pendingApprovals={msg.id === lastAssistantId ? pendingApprovals : undefined}
                  isLastAssistantMessage={msg.id === lastAssistantId}
                  conversationId={conversationId}
                />
              </div>
            ))}
          </Stack>
        </div>
      </Scrollbar>
      <button
        type="button"
        className={`${classes.scrollBtn} ${classes.scrollBtnTop}`}
        onClick={scrollToTop}
        aria-label="Scroll to top"
      >
        <IconChevronsUp size={10} />
      </button>
      <button
        type="button"
        className={`${classes.scrollBtn} ${classes.scrollBtnBottom}`}
        onClick={scrollToBottom}
        aria-label="Scroll to bottom"
      >
        <IconChevronsDown size={10} />
      </button>
    </div>
  );
}

/* ── Empty-conversation placeholder ─────────────────────────────────────
   Renders a big grayscale watermark avatar (when one resolves) above a
   compact two-line summary: scope-icon + model name, and provider chip.
   Missing pieces (no avatar resolved, no provider) silently drop out so
   the layout stays tight. The whole block is dimmed in CSS via `.emptyState`. */
interface EmptyStateProps {
  model?: string;
  modelIsRemote?: boolean;
}

function EmptyState({ model, modelIsRemote }: EmptyStateProps) {
  const presetAvatarAuthor = useUIStore((s) => s.presetAvatarAuthor);
  const presetProvider = useUIStore((s) => s.presetProvider);
  const ScopeIcon = modelIsRemote ? IconCloud : IconCpu;
  const showAvatar = !!presetAvatarAuthor || !!model;

  return (
    <div className={classes.emptyState}>
      {showAvatar && (
        <div className={classes.emptyAvatar} aria-hidden="true">
          <ModelAvatar
            avatarAuthor={presetAvatarAuthor ?? undefined}
            presetLabel={model}
            size={56}
          />
        </div>
      )}
      {model && (
        <div className={classes.emptyLabel}>
          <ScopeIcon size={11} stroke={1.6} />
          <span>{model}</span>
        </div>
      )}
      {presetProvider && (
        <div className={classes.emptyProvider}>
          <ModelAvatar
            avatarAuthor={presetAvatarAuthor ?? undefined}
            presetLabel={presetProvider}
            size={11}
          />
          <span>{presetProvider}</span>
        </div>
      )}
    </div>
  );
}
