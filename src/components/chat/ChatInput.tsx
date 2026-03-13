import { useRef, useCallback, useState, forwardRef, useImperativeHandle } from "react";
import { Textarea, ActionIcon, Group, Image, Box, Text, Tooltip, CopyButton } from "@mantine/core";
import { IconSend2, IconPaperclip, IconPlayerStop, IconX, IconFile, IconCopy, IconCheck, IconDownload, IconRefresh } from "@tabler/icons-react";
import { SlashCommandMenu } from "./SlashCommandMenu";
import { isSlashCommand } from "../../services/slashCommands";
import { isImageFile, validateFile, getAcceptTypes } from "../../utils/fileValidation";
import { exportMessageAsMarkdown } from "../../services/exportService";
import { useAppStore } from "../../stores/appStore";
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
    const fileInputRef = useRef<HTMLInputElement>(null);
    const presetLabel = useAppStore((s) => s.presetLabel);
    const speed = useAppStore((s) => s.streamingSpeed);
    const [value, setValue] = useState("");
    const [attachedFile, setAttachedFile] = useState<File | null>(null);
    const [previewUrl, setPreviewUrl] = useState<string | null>(null);
    const [fileError, setFileError] = useState<string | null>(null);
    const [showSlashMenu, setShowSlashMenu] = useState(false);

    // --- Input history (shell-style up/down) ---
    const historyIndex = useRef(-1); // -1 = not browsing
    const draft = useRef(""); // saves in-progress text when entering history

    const clearFile = useCallback(() => {
      setAttachedFile(null);
      setFileError(null);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }, [previewUrl]);

    const doAttachFile = useCallback(
      (file: File) => {
        const error = validateFile(file);
        if (error) {
          setFileError(error);
          return;
        }

        setFileError(null);
        setAttachedFile(file);
        if (previewUrl) URL.revokeObjectURL(previewUrl);

        if (isImageFile(file)) {
          setPreviewUrl(URL.createObjectURL(file));
        } else {
          setPreviewUrl(null); // text files get icon-only chip
        }
      },
      [previewUrl]
    );

    // Expose attachFile for parent (drag-and-drop from ChatPanel)
    useImperativeHandle(ref, () => ({ attachFile: doAttachFile }), [doAttachFile]);

    const handleFileSelect = useCallback(
      (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        doAttachFile(file);
      },
      [doAttachFile]
    );

    const handlePaste = useCallback(
      (e: React.ClipboardEvent) => {
        const items = e.clipboardData?.items;
        if (!items) return;

        for (const item of items) {
          if (item.kind === "file") {
            const file = item.getAsFile();
            if (file) {
              e.preventDefault();
              doAttachFile(file);
              return;
            }
          }
        }
        // If no files found, let normal text paste proceed
      },
      [doAttachFile]
    );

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

      if (!finalMessage) return;
      onSend(finalMessage, fileToSend);
      setValue("");
      clearFile();
      historyIndex.current = -1;
      draft.current = "";
    }, [onSend, value, attachedFile, clearFile]);

    const handleChange = useCallback((e: React.ChangeEvent<HTMLTextAreaElement>) => {
      const newValue = e.currentTarget.value;
      setValue(newValue);
      historyIndex.current = -1; // reset history browsing on manual input
      // Show slash menu when input starts with "/" and is on the first line
      setShowSlashMenu(isSlashCommand(newValue) && !newValue.includes("\n"));
    }, []);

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
      const noArgCommands = ["/models", "/clear", "/help", "/screenshot"];
      if (noArgCommands.includes(selected) || hasSpace) {
        // Defer to next tick so state updates first
        setTimeout(() => {
          const finalValue = hasSpace ? selected : selected;
          onSend(finalValue);
          setValue("");
          setShowSlashMenu(false);
        }, 0);
      }
    }, [onSend]);

    const handleKeyDown = useCallback(
      (e: React.KeyboardEvent) => {
        // Let slash menu handle navigation keys first
        if (showSlashMenu) {
          const menuEl = document.querySelector("[data-slash-menu]") as HTMLElement | null;
          if (menuEl) {
            const handler = (menuEl as unknown as { handleKeyDown?: (e: React.KeyboardEvent) => boolean }).handleKeyDown;
            if (handler?.(e)) return;
          }
        }

        // Shell-style history: up/down cycle through previous messages
        if (history.length > 0 && !showSlashMenu && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
          const isMultiline = value.includes("\n");
          if (!isMultiline) {
            if (e.key === "ArrowUp") {
              e.preventDefault();
              if (historyIndex.current === -1) {
                draft.current = value; // save current input
                historyIndex.current = history.length - 1;
              } else if (historyIndex.current > 0) {
                historyIndex.current--;
              }
              setValue(history[historyIndex.current]);
            } else {
              e.preventDefault();
              if (historyIndex.current === -1) return; // nothing to do
              if (historyIndex.current < history.length - 1) {
                historyIndex.current++;
                setValue(history[historyIndex.current]);
              } else {
                // Past newest — restore draft
                historyIndex.current = -1;
                setValue(draft.current);
              }
            }
            return;
          }
        }

        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          // Allow slash commands (like /screenshot) even while streaming
          if (isStreaming && !isSlashCommand(value)) return;
          handleSend();
        }
      },
      [handleSend, isStreaming, showSlashMenu, history, value]
    );

    const canSend = (value.trim().length > 0 || attachedFile !== null) && !disabled && !isStreaming;

    // Build the accept attribute for the file input
    const acceptTypes = getAcceptTypes();

    return (
      <Box className={classes.wrapper} style={{ position: "relative" }}>
        {/* Slash command autocomplete menu — outside container to avoid overflow:hidden clip */}
        <SlashCommandMenu
          input={value}
          visible={showSlashMenu}
          onSelect={handleSlashSelect}
        />

        <Box className={classes.container}>
          {/* Inline attachment preview */}
          {attachedFile && (
            <Box className={classes.attachmentRow}>
              <Box className={classes.attachmentChip}>
                {previewUrl ? (
                  <Image
                    src={previewUrl}
                    alt="Attachment"
                    h={40}
                    w={40}
                    radius={2}
                    fit="cover"
                  />
                ) : (
                  <Box className={classes.fileIcon}>
                    <IconFile size={20} stroke={1.5} />
                  </Box>
                )}
                <Text size="xs" c="dimmed" truncate style={{ maxWidth: 160 }}>
                  {attachedFile.name}
                </Text>
                <ActionIcon size="xs" variant="subtle" onClick={clearFile} aria-label="Remove attachment">
                  <IconX size={12} />
                </ActionIcon>
              </Box>
            </Box>
          )}
          {fileError && (
            <Text size="xs" c="red" px="sm" pt={4}>
              {fileError}
            </Text>
          )}

          {/* Input row */}
          <Group gap={0} align="flex-end" wrap="nowrap" className={classes.inputRow}>
            <Tooltip label="Attach file" position="top">
              <ActionIcon
                size="lg"
                variant="subtle"
                color="gray"
                onClick={() => fileInputRef.current?.click()}
                disabled={disabled || isStreaming}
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
              disabled={disabled}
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
              <Tooltip label="Send message" position="top">
                <ActionIcon
                  size="lg"
                  variant="subtle"
                  onClick={handleSend}
                  disabled={!canSend}
                  aria-label="Send message"
                  className={classes.sendBtn}
                  data-visible={canSend || undefined}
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
            <span className={classes.statusText} data-warn={value.length > 4000 || undefined}>
              {[
                ...(value.length > 0 ? [`${value.length.toLocaleString()} chars`] : []),
                ...(presetLabel ? [presetLabel] : []),
                ...(speed > 0 ? [`${speed.toFixed(1)} t/s`] : []),
              ].join(" \u00b7 ")}
            </span>
          </div>
        </Box>
      </Box>
    );
  }
);
