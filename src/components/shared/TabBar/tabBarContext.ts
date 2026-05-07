import { createContext, useContext } from "react";

export interface TabBarContextValue {
  /** ID of the active tab. */
  value: string;
  /** Called when the user activates a different tab. */
  onChange: (id: string) => void;
  /** Whether a tab is currently being dragged (for [data-dragging]). */
  draggingId: string | null;
  /** Tab whose drop indicator should render, with which side. */
  dropTargetId: string | null;
  dropSide: "left" | "right" | null;
  /** Pointer-down handler attached to a tab wrapper to start a drag. */
  onTabPointerDown: (e: React.PointerEvent, id: string) => void;
}

export const TabBarContext = createContext<TabBarContextValue | null>(null);

export function useTabBarContext(): TabBarContextValue {
  const ctx = useContext(TabBarContext);
  if (!ctx) {
    throw new Error("TabBar.* components must be rendered inside <TabBar>");
  }
  return ctx;
}
