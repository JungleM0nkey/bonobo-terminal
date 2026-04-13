import { useState, useEffect, useRef, useCallback } from "react";
import type { SearchAddon } from "@xterm/addon-search";
import { IconX, IconChevronUp, IconChevronDown } from "@tabler/icons-react";
import classes from "./TerminalSearch.module.css";

export interface TerminalSearchProps {
  searchAddon: SearchAddon | null;
  visible: boolean;
  onClose: () => void;
}

export function TerminalSearch({ searchAddon, visible, onClose }: TerminalSearchProps) {
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  // Focus input when search becomes visible
  useEffect(() => {
    if (visible) {
      // Small delay to ensure DOM is ready
      requestAnimationFrame(() => inputRef.current?.focus());
    } else {
      setQuery("");
      searchAddon?.clearDecorations();
    }
  }, [visible, searchAddon]);

  const findNext = useCallback(() => {
    if (!searchAddon || !query) return;
    searchAddon.findNext(query, { decorations: { activeMatchColorOverviewRuler: "#f59e0b", matchOverviewRuler: "#f59e0b40" } });
  }, [searchAddon, query]);

  const findPrevious = useCallback(() => {
    if (!searchAddon || !query) return;
    searchAddon.findPrevious(query, { decorations: { activeMatchColorOverviewRuler: "#f59e0b", matchOverviewRuler: "#f59e0b40" } });
  }, [searchAddon, query]);

  // Search as you type
  useEffect(() => {
    if (!visible || !searchAddon) return;
    if (query) {
      searchAddon.findNext(query, { decorations: { activeMatchColorOverviewRuler: "#f59e0b", matchOverviewRuler: "#f59e0b40" } });
    } else {
      searchAddon.clearDecorations();
    }
  }, [query, visible, searchAddon]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      onClose();
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (e.shiftKey) {
        findPrevious();
      } else {
        findNext();
      }
    }
  }, [onClose, findNext, findPrevious]);

  if (!visible) return null;

  return (
    <div className={classes.root}>
      <input
        ref={inputRef}
        type="text"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={handleKeyDown}
        placeholder="Search..."
        className={classes.input}
        spellCheck={false}
      />
      <button type="button" className={classes.btn} onClick={findPrevious} title="Previous (Shift+Enter)">
        <IconChevronUp size={13} />
      </button>
      <button type="button" className={classes.btn} onClick={findNext} title="Next (Enter)">
        <IconChevronDown size={13} />
      </button>
      <button type="button" className={classes.btn} onClick={onClose} title="Close (Esc)">
        <IconX size={13} />
      </button>
    </div>
  );
}
