import { useEffect } from "react";
import { useUIStore } from "../../../stores/uiStore.js";

// Global keyboard shortcuts. Mounted once at the app shell.
// - Ctrl/Cmd+Shift+S → opens the /capture overlay (screenshot or record).
export function useGlobalShortcuts() {
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        useUIStore.getState().openCaptureOverlay();
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, []);
}
