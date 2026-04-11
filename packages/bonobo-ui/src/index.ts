// CSS custom properties used by components
import "./theme/variables.css";

// Components
export { CollapsibleSection } from "./components/CollapsibleSection";
export type { CollapsibleSectionProps } from "./components/CollapsibleSection";

export { ErrorBoundary } from "./components/ErrorBoundary";
export type { ErrorBoundaryProps } from "./components/ErrorBoundary";

export { ModalPortal } from "./components/ModalPortal";
export type { ModalPortalProps } from "./components/ModalPortal";

export { CopyIconButton } from "./components/CopyIconButton";
export type { CopyIconButtonProps } from "./components/CopyIconButton";

export { ThemeToggle } from "./components/ThemeToggle";

export { ToolCallCard } from "./components/ToolCallCard";
export type { ToolCallCardProps } from "./components/ToolCallCard";

export { ErrorBlock } from "./components/ErrorBlock";
export type { ErrorBlockProps } from "./components/ErrorBlock";

export { AuthErrorBlock } from "./components/AuthErrorBlock";
export type { AuthErrorBlockProps } from "./components/AuthErrorBlock";

export { ThinkingBlock } from "./components/ThinkingBlock";
export type { ThinkingBlockProps } from "./components/ThinkingBlock";

export { PathChip } from "./components/PathChip";
export type { PathChipProps } from "./components/PathChip";

export { MessageSkeleton } from "./components/MessageSkeleton";

export { SvgPanZoomViewer } from "./components/SvgPanZoomViewer";
export type { SvgPanZoomViewerProps } from "./components/SvgPanZoomViewer";

export { FileAttachmentChip } from "./components/FileAttachmentChip";
export type { FileAttachmentChipProps } from "./components/FileAttachmentChip";

export { ModelStatusBanner } from "./components/ModelStatusBanner";
export type { ModelStatusBannerProps } from "./components/ModelStatusBanner";

export { ToolCallInline } from "./components/ToolCallInline";
export type { ToolCallInlineProps } from "./components/ToolCallInline";

export { ToolCallGroup } from "./components/ToolCallGroup";
export type { ToolCallGroupProps } from "./components/ToolCallGroup";

export { SourcesBlock } from "./components/SourcesBlock";
export type { SourcesBlockProps } from "./components/SourcesBlock";

export {
  ToolResultRenderer,
  CommandResult,
  FileContentResult,
  FileListResult,
  FileTreeResult,
  SearchResult,
  SymbolListResult,
  ToolListResult,
  RawResult,
  VideoResult,
  RunCodeResult,
} from "./components/ToolResults";

export { StreamingMarkdown } from "./components/StreamingMarkdown";
export type { StreamingMarkdownProps } from "./components/StreamingMarkdown";

export { useCodeBlockEnhancements } from "./components/StreamingMarkdown";
export type { UseCodeBlockEnhancementsOptions } from "./components/StreamingMarkdown";

export { useMermaidToolbar } from "./components/StreamingMarkdown";
export type { UseMermaidToolbarOptions } from "./components/StreamingMarkdown";

export { normalizeMarkdown, autolinkUrls, preprocessMermaid, sanitizeMermaid, shikiPlugin } from "./components/StreamingMarkdown";

export { SudoPrompt } from "./components/SudoPrompt";
export type { SudoPromptProps } from "./components/SudoPrompt";

export { McpServerPicker } from "./components/McpServerPicker";
export type { McpServerPickerProps } from "./components/McpServerPicker";

export { SlashCommandMenu } from "./components/SlashCommandMenu";
export type { SlashCommandMenuProps, SlashCommandMenuHandle } from "./components/SlashCommandMenu";

export { ResourcesOverlay } from "./components/ResourcesOverlay";
export type { ResourcesOverlayProps, ResourcesPayload } from "./components/ResourcesOverlay";

export { ChatSidebar } from "./components/ChatSidebar";
export type { ChatSidebarProps } from "./components/ChatSidebar";

// Hooks
export { useInputHistory } from "./hooks";
export type { UseInputHistoryOptions } from "./hooks";

export { useDragDrop } from "./hooks";

// Utilities
export {
  formatBytes,
  formatDate,
  formatDateShort,
  basename,
  fileToDataUrl,
  extractTextContent,
  formatFileSize,
  getFileExtension,
  getFileTypeColor,
  getFileIcon,
  isImageFile,
  isTextFile,
  validateFile,
  getAcceptTypes,
  groupToolCalls,
  extractSources,
  formatRelativeTime,
} from "./utils";

// Theme
export { createBonoboTheme } from "./theme";
export type { BonoboThemeOptions } from "./theme";

// Types
export type {
  RiskTier,
  ToolCall,
  ToolResult,
  ToolApprovalRequest,
  ToolApprovalResponse,
  InlineToolCallStatus,
  InlineToolCall,
  SourceCitation,
  ContentPart,
  TextContentPart,
  ImageContentPart,
  McpServerCardData,
  ChatSidebarItem,
  SlashCommand,
  CommandOption,
  ProcessInfo,
  CpuInfo,
  MemoryInfo,
  GpuInfo,
  DiskInfo,
  NetworkInfo,
  HostMetrics,
} from "./types";
