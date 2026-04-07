import { useCallback, useState, useEffect } from "react";
import "@xterm/xterm/css/xterm.css";
import { useTerminal } from "../../hooks/useTerminal";
import { TerminalSearch } from "./TerminalSearch";
import { DistroWatermark } from "./DistroWatermark";
import type { DistroId } from "./distroIcons";
import classes from "./Terminal.module.css";

interface TerminalProps {
  conversationId: string | null;
  distro?: DistroId;
}

export function TerminalView({ conversationId, distro = "unknown" }: TerminalProps) {
  const { attach, detectedDistro, searchAddonRef } = useTerminal({ conversationId });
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

  return (
    <div className={classes.wrapper}>
      <TerminalSearch
        searchAddon={searchAddonRef.current}
        visible={searchOpen}
        onClose={() => setSearchOpen(false)}
      />
      <DistroWatermark distro={activeDistro} />
      <div ref={containerRef} className={classes.root} />
    </div>
  );
}
