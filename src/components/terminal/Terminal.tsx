import { useCallback } from "react";
import "@xterm/xterm/css/xterm.css";
import { useTerminal } from "../../hooks/useTerminal";
import { DistroWatermark } from "./DistroWatermark";
import type { DistroId } from "./distroIcons";
import classes from "./Terminal.module.css";

interface TerminalProps {
  conversationId: string | null;
  distro?: DistroId;
}

export function TerminalView({ conversationId, distro = "unknown" }: TerminalProps) {
  const { attach, detectedDistro } = useTerminal({ conversationId });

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
      <DistroWatermark distro={activeDistro} />
      <div ref={containerRef} className={classes.root} />
    </div>
  );
}
