import { useCallback, useState, useRef, forwardRef, useImperativeHandle } from "react";
import { Textarea, ActionIcon, Group, Box, Text, Tooltip, CopyButton } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { IconSend2, IconPaperclip, IconPlayerStop, IconCopy, IconCheck, IconDownload, IconRefresh, IconPlayerPlay, IconChevronDown, IconSettings } from "@tabler/icons-react";
import { SlashCommandMenu } from "./SlashCommandMenu";
import type { SlashCommandMenuHandle } from "./SlashCommandMenu";
import { FileAttachmentChip } from "./FileAttachmentChip";
import { ModelPicker } from "./ModelPicker";
import { isSlashCommand } from "../../services/slashCommands";
import { isImageFile, getAcceptTypes } from "../../utils/fileValidation";
import { exportMessageAsMarkdown } from "../../services/exportService";
import { uploadDocument } from "../../services/knowledgeService";
import { apiFetch } from "../../services/api";
import { useUIStore } from "../../stores/uiStore.js";
import { useSettingsStore } from "../../stores/settingsStore.js";
import { useShallow } from "zustand/react/shallow";
import { useLlamaActions } from "../../hooks/useLlamaActions";
import { useInputHistory } from "../../hooks/useInputHistory";
import { useFileAttachment } from "../../hooks/useFileAttachment";
import { formatQuotaRenewal } from "../settings/modelPanelTypes";
import classes from "./ChatInput.module.css";

interface ChatInputProps {
  onSend: (message: string, file?: File) => void;
  onStop?: () => void;
  disabled?: boolean;
  isStreaming?: boolean;
  /** Last N user messages for up/down history cycling. Most recent last. */
  history?: string[];
  /** Text of the last assistant message (for copy/export actions) */
  lastAssistantText?: string | null;
  /** Timestamp of the last assistant message (for export filename) */
  lastAssistantTimestamp?: number;
  /** Callback to regenerate the last assistant response */
  onRegenerate?: () => void;
}

export interface ChatInputHandle {
  attachFile: (file: File) => void;
}

export const ChatInput = forwardRef<ChatInputHandle, ChatInputProps>(
  function ChatInput({ onSend, onStop, disabled = false, isStreaming = false, history = [], lastAssistantText, lastAssistantTimestamp, onRegenerate }, ref) {
    const { speed, llamaStatus, llamaError, presetIsRemote, syntheticQuota } =
      useUIStore(useShallow((s) => ({
        speed: s.streamingSpeed,
        llamaStatus: s.llamaStatus,
        llamaError: s.llamaError,
        presetIsRemote: s.presetIsRemote,
        syntheticQuota: s.syntheticQuota,
      })));
    const presetLabel = useSettingsStore((s) => s.presetLabel);
    const modelReady = presetIsRemote || llamaStatus === "running";
    const slashMenuRef = useRef<SlashCommandMenuHandle>(null);
    const [value, setValue] = useState("");
    const [showSlashMenu, setShowSlashMenu] = useState(false);
    const [bannerFlash, setBannerFlash] = useState(false);
    const [pickerOpen, setPickerOpen] = useState(false);
    const { handleAction, actionLoading } = useLlamaActions();
    const toggleSettings = useUIStore((s) => s.toggleSettings);

    // --- Extracted hooks ---
    const {
      attachedFile, previewUrl, fileError, fileInputRef,
      knowledgeMode, setKnowledgeMode,
      clearFile, doAttachFile, handleFileSelect, handlePaste,
    } = useFileAttachment();

    const { handleHistoryKey, resetHistory } = useInputHistory({
      history, value, setValue, showSlashMenu,
    });

    // Flash the banner when user tries to send with model not ready
    const flashBanner = useCallback(() => {
      setBannerFlash(true);
      setTimeout(() => setBannerFlash(false), 600);
    }, []);

    // Select preset from picker (does not auto-start)
    const setModel = useSettingsStore((s) => s.setModel);
    const setPresetIsRemote = useUIStore((s) => s.setPresetIsRemote);
    const handlePickerSelect = useCallback(async (presetId: string) => {
      setPickerOpen(false);
      try {
        const resp = await apiFetch("/api/llama/select", {
          method: "POST",
          body: JSON.stringify({ presetId }),
        });
        if (resp.ok) {
          const data = await resp.json() as { presetId: string; label: string; remote: boolean };
          setModel(presetId, data.label);
          setPresetIsRemote(data.remote);
        }
      } catch (e) { console.debug("[ChatInput] preset fetch failed:", e); }
    }, [setModel, setPresetIsRemote]);

    // Expose attachFile for parent (drag-and-drop from ChatPanel)
    useImperativeHandle(ref, () => ({ attachFile: doAttachFile }), [doAttachFile]);

    const handleExportLastMessage = useCallback(() => {
      if (lastAssistantText && lastAssistantTimestamp) {
        exportMessageAsMarkdown(lastAssistantText, "assistant", lastAssistantTimestamp);
      }
    }, [lastAssistantText, lastAssistantTimestamp]);

    const handleSend = useCallback(async () => {
      const trimmed = value.trim();
      if (!trimmed && !attachedFile) return;

      // Close menu if open
      setShowSlashMenu(false);

      let finalMessage = trimmed;
      let fileToSend: File | undefined;

      if (attachedFile) {
        if (isImageFile(attachedFile)) {
          fileToSend = attachedFile;
        } else if (knowledgeMode) {
          // KB mode — upload to knowledge base, don't inline file content
          try {
            const result = await uploadDocument(attachedFile);
            notifications.show({
              title: "Saved to Knowledge Base",
              message: `${result.filename} — ${result.chunkCount} chunks indexed`,
              color: "teal",
              autoClose: 4000,
            });
          } catch (err) {
            notifications.show({
              title: "KB upload failed",
              message: err instanceof Error ? err.message : "Unknown error",
              color: "red",
              autoClose: 5000,
            });
            clearFile();
            resetHistory();
            return;
          }
          // Send message text only (no file content inlined)
          finalMessage = trimmed;
          clearFile();
          if (!finalMessage) {
            resetHistory();
            return;
          }
        } else {
          // Text/code file — read content and inject into message
          const text = await attachedFile.text();
          const ext = attachedFile.name.split(".").pop() ?? "";
          const header = `**File: ${attachedFile.name}**`;
          const codeBlock = `\`\`\`${ext}\n${text}\n\`\`\``;
          finalMessage = trimmed
            ? `${header}\n${codeBlock}\n\n${trimmed}`
            : `${header}\n${codeBlock}`;
        }
      }

      if (!finalMessage && !fileToSend) return;
      onSend(finalMessage, fileToSend);
      setValue("");
      clearFile();
      resetHistory();
    }, [onSend, value, attachedFile, knowledgeMode, clearFile, resetHistory]);

    const handleChange = useCallback((e: React.ChangeEvent<HTMLTextAreaElement>) => {
      const newValue = e.currentTarget.value;
      setValue(newValue);
      resetHistory();
      // Show slash menu when input starts with "/" (even just "/" alone) and is on the first line
      const startsWithSlash = newValue.trimStart().startsWith("/");
      setShowSlashMenu(startsWithSlash && !newValue.includes("\n"));
    }, [resetHistory]);

    const handleSlashSelect = useCallback((selected: string) => {
      if (!selected) {
        // Escape pressed — close menu
        setShowSlashMenu(false);
        return;
      }
      // If selection is a command without args (e.g. "/models"), set it and send
      const hasSpace = selected.includes(" ");
      setValue(selected + (hasSpace ? "" : " "));
      // If it's a complete command with no args needed, or has args already, auto-send
      const noArgCommands = ["/models", "/clear", "/help", "/screenshot", "/resources", "/dump", "/record", "/stop-record"];
      if (noArgCommands.includes(selected) || hasSpace) {
        // Defer to next tick so state updates first
        setTimeout(() => {
          onSend(selected);
          setValue("");
          setShowSlashMenu(false);
        }, 0);
      }
    }, [onSend]);

    const handleKeyDown = useCallback(
      (e: React.KeyboardEvent) => {
        // Let slash menu handle navigation keys first
        if (showSlashMenu && slashMenuRef.current) {
          if (slashMenuRef.current.handleKeyDown(e)) return;
        }

        // Shell-style history: up/down cycle through previous messages
        if (handleHistoryKey(e)) return;

        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          const slash = isSlashCommand(value);
          // Allow slash commands even while streaming or when model isn't ready
          if (isStreaming && !slash) return;
          if (!modelReady && !slash) {
            if (value.trim()) flashBanner();
            return;
          }
          handleSend();
        }
      },
      [handleSend, isStreaming, modelReady, showSlashMenu, handleHistoryKey, value, flashBanner]
    );

    const hasContent = value.trim().length > 0 || attachedFile !== null;
    const isSlash = isSlashCommand(value);
    // Allow sending slash commands even when model isn't ready (they don't need the LLM)
    const canSend = hasContent && !disabled && !isStreaming && (modelReady || isSlash);

    // Build the accept attribute for the file input
    const acceptTypes = getAcceptTypes();

    return (
      <Box className={classes.wrapper} style={{ position: "relative" }}>
        {/* Slash command autocomplete menu — outside container to avoid overflow:hidden clip */}
        <SlashCommandMenu
          ref={slashMenuRef}
          input={value}
          visible={showSlashMenu}
          onSelect={handleSlashSelect}
        />

        <div className={classes.containerWrap}>
          {/* Model picker overlay — outside container to escape overflow:hidden */}
          {pickerOpen && (
            <>
              <div className={classes.pickerBackdrop} onClick={() => setPickerOpen(false)} />
              <div className={classes.pickerOverlay}>
                <ModelPicker
                  onSelect={handlePickerSelect}
                />
              </div>
            </>
          )}

        <Box className={classes.container}>
          {/* Model loading progress bar */}
          {llamaStatus === "starting" && <div className={classes.loadingBar} />}

          {/* Inline attachment preview */}
          {attachedFile && (
            <FileAttachmentChip
              file={attachedFile}
              previewUrl={previewUrl}
              onRemove={clearFile}
              isTextFile={!isImageFile(attachedFile)}
              knowledgeMode={knowledgeMode}
              onToggleKnowledgeMode={() => setKnowledgeMode(!knowledgeMode)}
            />
          )}
          {fileError && (
            <Text size="xs" c="red" px="sm" pt={4}>
              {fileError}
            </Text>
          )}

          {/* Model status banner — clickable model name + actions */}
          {(() => {
            const isStopped = llamaStatus === "stopped" || llamaStatus === "error";
            const isRunning = llamaStatus === "running";
            const isStopping = llamaStatus === "stopping" || actionLoading === "stop";
            const isStarting = llamaStatus === "starting";
            const actionsDisabled = isStopping || !!actionLoading;

            let statusText: string;
            if (presetIsRemote) statusText = presetLabel || "Remote model";
            else if (isStarting) statusText = presetLabel ? `${presetLabel} — starting` : "Starting model";
            else if (isStopping) statusText = presetLabel ? `${presetLabel} — stopping` : "Stopping model";
            else if (isRunning) statusText = presetLabel || "Model ready";
            else if (llamaStatus === "error") statusText = `Model error${llamaError ? `: ${llamaError.length > 60 ? llamaError.slice(0, 60) + "..." : llamaError}` : ""}`;
            else statusText = presetLabel ? `${presetLabel} — stopped` : "No model loaded";

            return (
              <div className={`${classes.modelBanner} ${bannerFlash ? classes.modelBannerFlash : ""}`}>
                <button
                  type="button"
                  className={classes.modelBannerLabel}
                  onClick={() => setPickerOpen((o) => !o)}
                >
                  <Text size="xs" c="dimmed" span>{statusText}</Text>
                  {(isStarting || isStopping) && <span className={classes.loadingDots} />}
                  <IconChevronDown size={10} className={classes.modelBannerChevron} data-open={pickerOpen || undefined} />
                </button>

                {/* Action buttons */}
                <span className={classes.modelBannerActions}>
                  <Tooltip label="Model settings" withArrow>
                    <ActionIcon size={18} variant="subtle" color="gray" onClick={() => { setPickerOpen(false); toggleSettings(); }}>
                      <IconSettings size={11} />
                    </ActionIcon>
                  </Tooltip>
                  {isStopped && !presetIsRemote && (
                    <Tooltip label="Start model" withArrow>
                      <ActionIcon size={18} variant="subtle" color="green" onClick={() => handleAction("start")} loading={actionLoading === "start"} disabled={!!actionLoading}>
                        <IconPlayerPlay size={11} />
                      </ActionIcon>
                    </Tooltip>
                  )}
                  {(isRunning || isStopping) && !presetIsRemote && (
                    <>
                      <Tooltip label="Restart model" withArrow>
                        <ActionIcon size={18} variant="subtle" color="gray" onClick={() => handleAction("restart")} loading={actionLoading === "restart"} disabled={actionsDisabled}>
                          <IconRefresh size={11} />
                        </ActionIcon>
                      </Tooltip>
                      <Tooltip label={isStopping ? "Stopping..." : "Stop model"} withArrow>
                        <ActionIcon size={18} variant="subtle" color="red" onClick={() => handleAction("stop")} loading={isStopping} disabled={actionsDisabled}>
                          <IconPlayerStop size={11} />
                        </ActionIcon>
                      </Tooltip>
                    </>
                  )}
                </span>
              </div>
            );
          })()}

          {/* Input row */}
          <Group gap={0} align="flex-end" wrap="nowrap" className={classes.inputRow} data-muted={llamaStatus === "starting" || undefined}>
            <Tooltip label="Attach file" position="top">
              <ActionIcon
                size="lg"
                variant="subtle"
                color="gray"
                onClick={() => fileInputRef.current?.click()}
                disabled={disabled || isStreaming || llamaStatus === "starting"}
                aria-label="Attach file"
                className={classes.iconBtn}
              >
                <IconPaperclip size={16} stroke={1.5} />
              </ActionIcon>
            </Tooltip>
            <input
              ref={fileInputRef}
              type="file"
              accept={acceptTypes}
              style={{ display: "none" }}
              onChange={handleFileSelect}
            />
            <span className={classes.prompt}>{">"}_</span>
            <Textarea
              className={classes.textarea}
              placeholder="Type a message... (/ for commands)"
              autosize
              minRows={1}
              maxRows={8}
              disabled={disabled || llamaStatus === "starting"}
              value={value}
              onChange={handleChange}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              variant="unstyled"
            />
            {isStreaming ? (
              <Tooltip label="Stop generating" position="top">
                <ActionIcon
                  size="sm"
                  variant="subtle"
                  color="red"
                  onClick={onStop}
                  aria-label="Stop generating"
                  className={classes.iconBtn}
                >
                  <IconPlayerStop size={14} stroke={1.5} />
                </ActionIcon>
              </Tooltip>
            ) : (
              <Tooltip
                label={
                  !modelReady && !isSlash && hasContent
                    ? `Model is ${llamaStatus} — start it first`
                    : "Send message"
                }
                position="top"
              >
                <ActionIcon
                  size="lg"
                  variant="subtle"
                  onClick={() => {
                    if (!modelReady && !isSlash && hasContent) {
                      flashBanner();
                    } else {
                      handleSend();
                    }
                  }}
                  disabled={!canSend && !(hasContent && !isSlash && !modelReady)}
                  aria-label="Send message"
                  className={classes.sendBtn}
                  data-visible={canSend || (hasContent && !isSlash && !modelReady) || undefined}
                >
                  <IconSend2 size={16} stroke={1.5} />
                </ActionIcon>
              </Tooltip>
            )}
          </Group>

          {/* Info row: message actions (left) + status (right) */}
          <div className={classes.infoRow}>
            <div className={classes.actions}>
              {lastAssistantText && !isStreaming && (
                <>
                  {onRegenerate && (
                    <Tooltip label="Regenerate" position="top">
                      <ActionIcon variant="subtle" size={20} color="gray" onClick={onRegenerate} aria-label="Regenerate response">
                        <IconRefresh size={12} />
                      </ActionIcon>
                    </Tooltip>
                  )}
                  <CopyButton value={lastAssistantText}>
                    {({ copied, copy }) => (
                      <Tooltip label={copied ? "Copied" : "Copy"} position="top">
                        <ActionIcon variant="subtle" size={20} color={copied ? "teal" : "gray"} onClick={copy} aria-label="Copy message">
                          {copied ? <IconCheck size={12} /> : <IconCopy size={12} />}
                        </ActionIcon>
                      </Tooltip>
                    )}
                  </CopyButton>
                  <Tooltip label="Save as Markdown" position="top">
                    <ActionIcon variant="subtle" size={20} color="gray" onClick={handleExportLastMessage} aria-label="Save as Markdown">
                      <IconDownload size={12} />
                    </ActionIcon>
                  </Tooltip>
                </>
              )}
            </div>
            <div className={classes.statusRight}>
              {presetIsRemote && syntheticQuota && (
                <span className={classes.quotaChip}>
                  <span
                    className={classes.quotaMiniBar}
                    style={{ "--quota-pct": `${Math.min(100, (syntheticQuota.requests / syntheticQuota.limit) * 100)}%` } as React.CSSProperties}
                    data-warn={syntheticQuota.requests / syntheticQuota.limit > 0.7 || undefined}
                    data-critical={syntheticQuota.requests / syntheticQuota.limit > 0.9 || undefined}
                  />
                  <span className={classes.quotaLabel}>
                    {syntheticQuota.requests}/{syntheticQuota.limit}
                  </span>
                  <span className={classes.quotaRenewal}>
                    {formatQuotaRenewal(syntheticQuota.renewsAt)}
                  </span>
                </span>
              )}
              <span className={classes.statusText} data-warn={value.length > 4000 || undefined}>
                {[
                  ...(value.length > 0 ? [`${value.length.toLocaleString()} chars`] : []),
                  ...(speed > 0 ? [`${speed.toFixed(1)} t/s`] : []),
                ].join(" \u00b7 ")}
              </span>
            </div>
          </div>
        </Box>
        </div>
      </Box>
    );
  }
);
