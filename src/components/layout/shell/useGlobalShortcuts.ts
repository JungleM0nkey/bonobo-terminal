import { useEffect } from "react";

// Global keyboard shortcuts. Mounted once at the app shell.
// - Ctrl/Cmd+Shift+S → fires `bonobo:screenshot`, picked up by ChatPanel.
export function useGlobalShortcuts() {
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent("bonobo:screenshot"));
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, []);
}
