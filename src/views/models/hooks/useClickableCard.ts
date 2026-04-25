import type { CSSProperties, KeyboardEvent } from "react";

/**
 * Card-as-button props: `role`, `tabIndex`, click + keyboard handlers,
 * `aria-label`, and pointer cursor. Three Models-tab card surfaces use the
 * same wrapping pattern; this collapses the duplication.
 */
export function useClickableCard(onOpen: () => void, ariaLabel: string): {
  role: "button";
  tabIndex: 0;
  onClick: () => void;
  onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => void;
  "aria-label": string;
  style: CSSProperties;
} {
  return {
    role: "button",
    tabIndex: 0,
    onClick: onOpen,
    onKeyDown: (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        onOpen();
      }
    },
    "aria-label": ariaLabel,
    style: { cursor: "pointer" },
  };
}
