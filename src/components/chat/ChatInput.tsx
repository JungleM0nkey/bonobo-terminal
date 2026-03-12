import { useRef, useCallback, useState, forwardRef, useImperativeHandle } from "react";
import { Textarea, ActionIcon, Group, Image, Box, Text, Tooltip } from "@mantine/core";
import { IconSend2, IconPaperclip, IconPlayerStop, IconX, IconFile } from "@tabler/icons-react";
import { SlashCommandMenu } from "./SlashCommandMenu";
import { isSlashCommand } from "../../services/slashCommands";
import classes from "./ChatInput.module.css";

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

/** MIME types we accept for text/code files. */
const TEXT_MIME_TYPES = new Set([
  "text/plain", "text/markdown", "text/html", "text/css", "text/xml", "text/csv",
  "application/json", "application/xml", "application/javascript", "application/typescript",
  "application/x-yaml", "application/toml", "application/x-sh",
]);

/** Extensions accepted when MIME type is unreliable (e.g. .ts → "video/mp2t"). */
const TEXT_EXTENSIONS = new Set([
  "txt", "md", "json", "xml", "html", "css", "js", "mjs", "cjs",
  "ts", "tsx", "jsx", "py", "rb", "go", "rs", "java", "c", "cpp", "h", "hpp",
  "sh", "bash", "zsh", "fish", "yaml", "yml", "toml", "ini", "conf", "env",
  "sql", "graphql", "gql", "proto", "vue", "svelte", "lua", "zig", "hs",
  "csv", "log", "dockerfile", "makefile", "gitignore",
]);

const MAX_IMAGE_SIZE = 10 * 1024 * 1024; // 10MB
const MAX_TEXT_SIZE = 512 * 1024; // 512KB

export function isImageFile(file: File): boolean {
  return IMAGE_TYPES.has(file.type);
}

function isTextFile(file: File): boolean {
  if (TEXT_MIME_TYPES.has(file.type)) return true;
  if (file.type.startsWith("text/")) return true;
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  return TEXT_EXTENSIONS.has(ext);
}

export function validateFile(file: File): string | null {
  if (isImageFile(file)) {
    if (file.size > MAX_IMAGE_SIZE) {
      return `File too large: ${(file.size / 1024 / 1024).toFixed(1)}MB (max 10MB)`;
    }
    return null;
  }
  if (isTextFile(file)) {
    if (file.size > MAX_TEXT_SIZE) {
      return `File too large: ${(file.size / 1024).toFixed(0)}KB (max 512KB for text files)`;
    }
    return null;
  }
  return `Unsupported file type: ${file.type || file.name.split(".").pop()}`;
}

interface ChatInputProps {
  onSend: (message: string, file?: File) => void;
  onStop?: () => void;
  disabled?: boolean;
  isStreaming?: boolean;
  /** Last N user messages for up/down history cycling. Most recent last. */
  history?: string[];
}

export interface ChatInputHandle {
  attachFile: (file: File) => void;
}

export const ChatInput = forwardRef<ChatInputHandle, ChatInputProps>(
  function ChatInput({ onSend, onStop, disabled = false, isStreaming = false, history = [] }, ref) {
    const fileInputRef = useRef<HTMLInputElement>(null);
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
      const noArgCommands = ["/models", "/clear", "/help"];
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
          if (isStreaming) return;
          handleSend();
        }
      },
      [handleSend, isStreaming, showSlashMenu, history, value]
    );

    const canSend = (value.trim().length > 0 || attachedFile !== null) && !disabled && !isStreaming;

    // Build the accept attribute for the file input
    const acceptTypes = [
      ...IMAGE_TYPES,
      ...TEXT_MIME_TYPES,
      ...[...TEXT_EXTENSIONS].map((e) => `.${e}`),
    ].join(",");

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
        </Box>

        {/* Footer: char count */}
        {value.length > 0 && (
          <Text className={classes.charCount} c={value.length > 4000 ? "red" : "dimmed"} ta="right" px="sm" pt={4} pb={2}>
            {value.length.toLocaleString()} chars
          </Text>
        )}
      </Box>
    );
  }
);
