import { useRef, useCallback, useEffect } from "react";

interface UseInputHistoryOptions {
  history: string[];
  value: string;
  setValue: (v: string) => void;
  showSlashMenu: boolean;
}

/**
 * Shell-style up/down input history cycling.
 * Returns `handleHistoryKey` (true if consumed) and `resetHistory`.
 */
export function useInputHistory({ history, value, setValue, showSlashMenu }: UseInputHistoryOptions) {
  const historyIndex = useRef(-1); // -1 = not browsing
  const draft = useRef(""); // saves in-progress text when entering history

  // Reset history index when conversation changes (history identity changes)
  useEffect(() => {
    historyIndex.current = -1;
    draft.current = "";
  }, [history]);

  const handleHistoryKey = useCallback(
    (e: React.KeyboardEvent): boolean => {
      if (history.length === 0 || showSlashMenu) return false;
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return false;

      const isMultiline = value.includes("\n");
      if (isMultiline) return false;

      if (e.key === "ArrowUp") {
        e.preventDefault();
        if (historyIndex.current === -1) {
          draft.current = value; // save current input
          historyIndex.current = history.length - 1;
        } else if (historyIndex.current > 0) {
          historyIndex.current--;
        }
        setValue(history[historyIndex.current]);
      } else {
        e.preventDefault();
        if (historyIndex.current === -1) return true; // nothing to do
        if (historyIndex.current < history.length - 1) {
          historyIndex.current++;
          setValue(history[historyIndex.current]);
        } else {
          // Past newest — restore draft
          historyIndex.current = -1;
          setValue(draft.current);
        }
      }
      return true;
    },
    [history, value, setValue, showSlashMenu]
  );

  const resetHistory = useCallback(() => {
    historyIndex.current = -1;
    draft.current = "";
  }, []);

  return { handleHistoryKey, resetHistory };
}
