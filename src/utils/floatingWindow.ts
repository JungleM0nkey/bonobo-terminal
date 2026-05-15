import type { FloatingDragPosition } from "@bonobo/ui";

/**
 * Shared layout constants for floating-window minimize behavior.
 *
 * `@bonobo/ui`'s `<FloatingWindow>` renders a 260×32 chip when minimized and
 * defaults its dock position to the bottom-right corner of the viewport.
 * The host app docks chips into the bottom-LEFT corner instead so they line
 * up with the status footer (see `StatusBar.tsx`) rather than competing for
 * space with the floating action affordances on the right.
 *
 * The chip occupies the same 32px vertical slot as the AppShell footer, so
 * `top = innerHeight - 32` lands the chip flush inside the footer row at
 * the left edge. The chip's own background opaque-overlays the footer
 * underneath, which is intentional — the left side of the footer is empty
 * after the ModelStatusPill removal, so there's nothing visible to hide.
 */
const FOOTER_HEIGHT = 32;

/** Bottom-left dock anchor for minimized floating windows. Evaluated on each
 *  minimize so a viewport resize during the session lands the chip in the
 *  right place. */
export function bottomLeftMinimizedAnchor(): FloatingDragPosition {
  return {
    left: 8,
    top: window.innerHeight - FOOTER_HEIGHT,
  };
}
