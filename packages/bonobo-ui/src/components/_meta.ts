import type { Category } from "../federation/types";

export interface ComponentMeta {
  slug: string;
  name: string;
  category: Category;
  description: string;
}

// Ordered by category then alphabetical. Only includes components that are
// extracted into this library — host-only components belong in the terminal
// repo, not the component viewer.
export const COMPONENT_META: ComponentMeta[] = [
  // Inputs & Forms
  { slug: "copy-icon-button", name: "CopyIconButton", category: "Inputs", description: "One-click clipboard copy with tooltip feedback." },
  { slug: "file-attachment-chip", name: "FileAttachmentChip", category: "Inputs", description: "Chip summarizing an attached file with remove affordance." },
  { slug: "mcp-server-picker", name: "McpServerPicker", category: "Inputs", description: "Grid of MCP server cards with connect/register actions." },
  { slug: "path-chip", name: "PathChip", category: "Inputs", description: "Compact filesystem path chip with optional copy button." },
  { slug: "slash-command-menu", name: "SlashCommandMenu", category: "Inputs", description: "Autocomplete popup for /command style inputs." },
  // Display & Messages
  { slug: "auth-error-block", name: "AuthErrorBlock", category: "Display", description: "Banner shown when the user is unauthenticated." },
  { slug: "error-block", name: "ErrorBlock", category: "Display", description: "Styled error message with optional retry action." },
  { slug: "message-skeleton", name: "MessageSkeleton", category: "Display", description: "Placeholder shimmer for loading chat messages." },
  { slug: "sources-block", name: "SourcesBlock", category: "Display", description: "Collapsible list of cited web sources." },
  { slug: "streaming-markdown", name: "StreamingMarkdown", category: "Display", description: "Streamed markdown with Shiki highlighting, Mermaid, and tables." },
  { slug: "thinking-block", name: "ThinkingBlock", category: "Display", description: "Collapsible block for reasoning / chain-of-thought." },
  { slug: "tool-call-card", name: "ToolCallCard", category: "Display", description: "Full-width card summarizing a tool invocation." },
  { slug: "tool-call-group", name: "ToolCallGroup", category: "Display", description: "Grouped batch of related tool calls." },
  { slug: "tool-call-inline", name: "ToolCallInline", category: "Display", description: "Inline tool-call pill for dense timelines." },
  // Layout & Containers
  { slug: "chat-sidebar", name: "ChatSidebar", category: "Layout", description: "Conversation list with activity, delete, and export menus." },
  { slug: "collapsible-section", name: "CollapsibleSection", category: "Layout", description: "Toggle-header section with icon, label, and optional extra slot." },
  { slug: "error-boundary", name: "ErrorBoundary", category: "Layout", description: "React error boundary with fallback UI." },
  { slug: "modal-portal", name: "ModalPortal", category: "Layout", description: "Portal-mounted modal shell with outside-click dismiss." },
  // Status & System
  { slug: "model-status-banner", name: "ModelStatusBanner", category: "Status", description: "Top banner showing current model state and health." },
  { slug: "sudo-prompt", name: "SudoPrompt", category: "Status", description: "Secure password prompt for sudo commands." },
  { slug: "theme-toggle", name: "ThemeToggle", category: "Status", description: "Mantine color scheme toggle (light / dark)." },
  // Specialized
  { slug: "svg-pan-zoom-viewer", name: "SvgPanZoomViewer", category: "Specialized", description: "Interactive SVG viewer with pan and zoom." },
];
