import { useCallback, useMemo, useState, useEffect } from "react";
import type { SearchAddon } from "@xterm/addon-search";
import { useTerminalHeadless } from "../../hooks/terminal/useTerminalHeadless";
import { TerminalSearch } from "./TerminalSearch";
import { DistroWatermark } from "./DistroWatermark";
import { BlockOverlayLayer } from "./BlockOverlayLayer";
import type { DistroId } from "./distroIcons";
import classes from "./Terminal.module.css";

interface TerminalProps {
  conversationId: string | null;
  distro?: DistroId;
}

export function TerminalView({ conversationId, distro = "unknown" }: TerminalProps) {
  const {
    attach,
    detectedDistro,
    searchRef,
    blockOverlayRef,
    terminalRef,
    viewportYStore,
    cellMetrics,
    hostElement,
  } = useTerminalHeadless({ conversationId });
  const [searchOpen, setSearchOpen] = useState(false);

  // Ctrl+Shift+F to toggle terminal search
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.shiftKey && e.key === "F") {
        e.preventDefault();
        setSearchOpen((o) => !o);
      }
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, []);

  const containerRef = useCallback(
    (node: HTMLDivElement | null) => {
      attach(node);
    },
    [attach]
  );

  // WS-detected distro takes priority over prop
  const activeDistro = detectedDistro ?? distro;

  // Our TerminalSearch class structurally implements findNext/findPrevious
  // matching SearchAddon's API; cast for the @bonobo/ui component contract.
  // Memoize so React.memo on TerminalSearch can bail out when the ref
  // identity hasn't changed (the ref object is mutable, .current shifts only
  // when the conversation switches).
  const searchAdapter = useMemo(
    () => searchRef.current as unknown as SearchAddon | null,
    [searchRef.current],
  );

  const term = terminalRef.current;
  const overlay = blockOverlayRef.current;
  const showBlockLayer =
    term !== null &&
    overlay !== null &&
    cellMetrics.cellHeight > 0 &&
    hostElement !== null;

  return (
    <div className={classes.wrapper}>
      <TerminalSearch
        searchAddon={searchAdapter}
        visible={searchOpen}
        onClose={() => setSearchOpen(false)}
      />
      <DistroWatermark distro={activeDistro} />
      <div ref={containerRef} className={classes.root} />
      {showBlockLayer && (
        <BlockOverlayLayer
          term={term}
          overlay={overlay}
          metrics={cellMetrics}
          viewportYStore={viewportYStore}
          hostElement={hostElement}
        />
      )}
    </div>
  );
}
