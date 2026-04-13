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

// ── Recovered exports ─────────────────────────────────────

// Layout primitives
export { Scrollbar } from "./components/Scrollbar/Scrollbar";
export type { ScrollbarProps } from "./components/Scrollbar/Scrollbar";
export { PageHeader } from "./components/PageHeader/PageHeader";
export type { PageHeaderProps } from "./components/PageHeader/PageHeader";
export { SplitPaneShell } from "./components/SplitPaneShell/SplitPaneShell";
export type { SplitPaneShellProps } from "./components/SplitPaneShell/SplitPaneShell";
export { NavSidebar } from "./components/NavSidebar/NavSidebar";
export type {
  NavSidebarProps,
  NavSidebarGroup,
  NavSidebarItem,
  NavSidebarFilter,
} from "./components/NavSidebar/NavSidebar";
export { PanelTabs } from "./components/PanelTabs/PanelTabs";
export type {
  PanelTabsProps,
  PanelTabsListProps,
  PanelTabsTabProps,
  PanelTabsPanelProps,
  PanelTabsActionsProps,
} from "./components/PanelTabs/PanelTabs";

// Settings components (model panel)
export { CrashHistoryPanel } from "./components/CrashHistoryPanel/CrashHistoryPanel";
export type { CrashHistoryPanelProps } from "./components/CrashHistoryPanel/CrashHistoryPanel";
export { PresetCard } from "./components/PresetCard/PresetCard";
export type { PresetCardProps } from "./components/PresetCard/PresetCard";
export { ProviderGroup } from "./components/ProviderGroup/ProviderGroup";
export type { ProviderGroupProps, ProviderStatus } from "./components/ProviderGroup/ProviderGroup";
export { ResourceBar } from "./components/ResourceBar/ResourceBar";
export type { ResourceBarProps } from "./components/ResourceBar/ResourceBar";

// Terminal
export { DistroIcon } from "./components/DistroIcon/DistroIcon";
export type { DistroId } from "./components/DistroIcon/DistroIcon";
export { DistroWatermark } from "./components/DistroWatermark/DistroWatermark";
export { TerminalSearch } from "./components/TerminalSearch/TerminalSearch";
export type { TerminalSearchProps } from "./components/TerminalSearch/TerminalSearch";
export {
  TERMINAL_THEMES,
  DEFAULT_THEME_ID,
  findTerminalTheme,
} from "./utils/terminalThemes";
export type { TerminalTheme } from "./utils/terminalThemes";

// Shared input
export { DirectoryPicker } from "./components/DirectoryPicker/DirectoryPicker";
export type { DirectoryPickerProps } from "./components/DirectoryPicker/DirectoryPicker";

// Knowledge map
export { KMapDetailPanel } from "./components/KMapDetailPanel/KMapDetailPanel";
export { KMapLegend, CATEGORY_COLOR, CATEGORY_LABEL } from "./components/KMapLegend/KMapLegend";
export type {
  KMapNodeData,
  NodeCategory,
  QdrantStats,
  EmbeddingStatsData,
  KnowledgeMapResponse,
} from "./utils/knowledgeMapData";

// Memory graph
export { MemoryDetailPanel } from "./components/MemoryDetailPanel/MemoryDetailPanel";
export { MemoryLegend } from "./components/MemoryLegend/MemoryLegend";
export { MemoryStatsOverlay } from "./components/MemoryStatsOverlay/MemoryStatsOverlay";
export {
  NODE_COLORS,
  NODE_TYPE_LABELS,
  LINK_COLORS,
  LINK_TYPE_LABELS,
  nodeSize,
} from "./utils/memoryGraphData";
export type {
  MemoryGraphNode,
  MemoryGraphLink,
  MemoryGraphStats,
  MemoryGraphResponse,
} from "./utils/memoryGraphData";

// Polychrome icons
export {
  PolyBrain,
  PolyFile,
  PolyLayerGroup,
  PolyTools,
  PolyGlobe,
  PolySearch,
  PolyPlug,
  PolyClock,
  PolyWindow,
  PolyWrench,
  PolyCode,
  PolyShield,
  PolyChartLine,
  PolyCompass,
} from "./components/PolyIcons/PolyIcons";

// Specialized rows
export { DownloadItemRow } from "./components/DownloadItemRow/DownloadItemRow";
export type { DownloadItemRowProps } from "./components/DownloadItemRow/DownloadItemRow";
export { ScreenshotItemRow } from "./components/ScreenshotItemRow/ScreenshotItemRow";
export type { ScreenshotItemRowProps } from "./components/ScreenshotItemRow/ScreenshotItemRow";

// Hooks
export { useFileAttachment } from "./hooks/useFileAttachment";

// Model preset types + utilities
export type {
  LlamaStatus,
  LlamaConfig,
  ModelPreset,
  PresetTag,
  CrashRecord,
  SyntheticStatusData,
} from "./types/modelPreset";
export {
  chipLabel,
  extractTags,
  extractSpeed,
  formatContext,
  formatQuotaRenewal,
  formatModelFileSize,
} from "./types/modelPreset";
export type { ResourceStats } from "./types/resources";

// Download/screenshot types
export type { DownloadItem, DownloadStatus } from "./types/downloads";
export type { ScreenshotEntry } from "./types/screenshots";

// Timing constants
export {
  FEEDBACK_RESET_MS,
  TOAST_DURATION_MS,
  TOAST_FADE_MS,
  SEARCH_DEBOUNCE_MS,
  STREAM_RECONNECT_MS,
  SSE_READ_TIMEOUT_MS,
  HEALTH_POLL_MS,
  KMAP_POLL_MS,
  GRAPH_DEBOUNCE_MS,
  GRAPH_POST_RESPONSE_MS,
  CONFIRM_RESET_MS,
  VRAM_POLL_MS,
} from "./utils/timing";
