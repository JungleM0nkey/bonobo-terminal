/**
 * Capture target resolution for the /capture overlay.
 *
 * Three logical targets:
 *   - "left"  → the chat panel (left side of the main panel split)
 *   - "right" → the right panel (tabs, terminal, screenshots, etc.)
 *   - "full"  → the entire app viewport
 *
 * Left/right panels are identified by `data-panel-id` attributes set on
 * the `<Panel>` wrappers in `AppLayout.tsx`. Full-screen falls back to
 * `document.body` (the AppShell main element doesn't include the footer
 * status bar in its bounds; for screenshots we want the whole thing).
 */

export type CaptureTargetId = "left" | "right" | "full";

export interface CaptureTarget {
  id: CaptureTargetId;
  label: string;
  element: HTMLElement;
  rect: DOMRect;
}

const LABELS: Record<CaptureTargetId, string> = {
  left: "Left Panel",
  right: "Right Panel",
  full: "Full Screen",
};

export function resolveCaptureTarget(id: CaptureTargetId): CaptureTarget | null {
  let element: HTMLElement | null = null;

  if (id === "full") {
    element = document.body;
  } else {
    element = document.querySelector<HTMLElement>(`[data-panel-id="${id}"]`);
  }

  if (!element) return null;
  return {
    id,
    label: LABELS[id],
    element,
    rect: element.getBoundingClientRect(),
  };
}
