import {
  IconCamera,
  IconChartDots3,
  IconCpu,
  IconDatabase,
  IconDownload,
  IconFolderCode,
  IconGauge,
  IconTerminal,
  IconTopologyStar3,
  IconWand,
} from "@tabler/icons-react";
import type { ReactElement } from "react";

export interface RightTabConfig {
  /** Stable tab id; also the key in `hiddenTabs[]` and `rightTabOrder[]`. */
  id: string;
  /** Display label, hidden in compact mode. */
  label: string;
  /** Icon (Tabler icon at 14px). */
  icon: ReactElement;
  /** When true the tab cannot be hidden via Settings (e.g. terminal). */
  alwaysVisible?: boolean;
  /**
   * When true the tab is conditionally rendered by the consumer (e.g. diagram
   * appears only when SVG is present) and is excluded from the Settings
   * hide/show toggle list.
   */
  ephemeral?: boolean;
}

/**
 * Single source of truth for right-panel tabs. Consumed by:
 *   - `RightPanel.tsx` — drives the `<TabBar>` JSX iteration.
 *   - `GeneralSettingsTab.tsx` — drives the hide/show toggles in Settings.
 *
 * Order here is the canonical default. The user's persisted reorder lives in
 * `settingsStore.rightTabOrder`; consumers merge the two via
 * {@link mergeOrderedTabIds}.
 */
export const RIGHT_TABS: RightTabConfig[] = [
  { id: "terminal", label: "Terminal", icon: <IconTerminal size={14} />, alwaysVisible: true },
  { id: "knowledge", label: "Graph", icon: <IconTopologyStar3 size={14} /> },
  { id: "downloads", label: "Downloads", icon: <IconDownload size={14} /> },
  { id: "screenshots", label: "Screenshots", icon: <IconCamera size={14} /> },
  { id: "benchmarks", label: "Benchmarks", icon: <IconGauge size={14} /> },
  { id: "kb", label: "KB", icon: <IconDatabase size={14} /> },
  { id: "projects", label: "Projects", icon: <IconFolderCode size={14} /> },
  { id: "models", label: "Models", icon: <IconCpu size={14} /> },
  { id: "skills", label: "Skills", icon: <IconWand size={14} /> },
  { id: "diagram", label: "Diagram", icon: <IconChartDots3 size={14} />, ephemeral: true },
];

/**
 * Merge persisted user order with the canonical config order.
 * - Stale ids (no longer in config) are dropped.
 * - New tabs added to config are appended at the end.
 * - Empty persisted order falls back to canonical order.
 * - Ephemeral tabs are excluded; the consumer adds them dynamically.
 */
export function mergeOrderedTabIds(persistedOrder: string[]): string[] {
  const canonical = RIGHT_TABS.filter((t) => !t.ephemeral).map((t) => t.id);
  if (persistedOrder.length === 0) return canonical;
  const known = new Set(canonical);
  const filtered = persistedOrder.filter((id) => known.has(id));
  const filteredSet = new Set(filtered);
  const missing = canonical.filter((id) => !filteredSet.has(id));
  return [...filtered, ...missing];
}
