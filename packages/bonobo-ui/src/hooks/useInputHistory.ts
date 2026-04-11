import { useRef, useCallback, useEffect } from "react";

export interface UseInputHistoryOptions {
  history: string[];
  value: string;
  setValue: (v: string) => void;
  /** When true, history cycling is suppressed (e.g., during menu navigation). */
  disabled?: boolean;
}

/**
 * Shell-style up/down input history cycling.
 * Returns `handleHistoryKey` (true if consumed) and `resetHistory`.
 */
export function useInputHistory({ history, value, setValue, disabled }: UseInputHistoryOptions) {
  const historyIndex = useRef(-1);
  const draft = useRef("");

  useEffect(() => {
    historyIndex.current = -1;
    draft.current = "";
  }, [history]);

  const handleHistoryKey = useCallback(
    (e: React.KeyboardEvent): boolean => {
      if (history.length === 0 || disabled) return false;
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return false;

      const isMultiline = value.includes("\n");
      if (isMultiline) return false;

      if (e.key === "ArrowUp") {
        e.preventDefault();
        if (historyIndex.current === -1) {
          draft.current = value;
          historyIndex.current = history.length - 1;
        } else if (historyIndex.current > 0) {
          historyIndex.current--;
        }
        setValue(history[historyIndex.current]);
      } else {
        e.preventDefault();
        if (historyIndex.current === -1) return true;
        if (historyIndex.current < history.length - 1) {
          historyIndex.current++;
          setValue(history[historyIndex.current]);
        } else {
          historyIndex.current = -1;
          setValue(draft.current);
        }
      }
      return true;
    },
    [history, value, setValue, disabled]
  );

  const resetHistory = useCallback(() => {
    historyIndex.current = -1;
    draft.current = "";
  }, []);

  return { handleHistoryKey, resetHistory };
}
