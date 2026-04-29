import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { KMapDetailPanel as LibKMapDetailPanel } from "@bonobo/ui";
import type { KMapNodeData } from "./knowledgeMapData";
import { ModelAvatar } from "../shared/ModelAvatar.js";
import classes from "./KMapDetailPanel.module.css";

/**
 * Local wrapper around `@bonobo/ui`'s `KMapDetailPanel` that overlays the
 * active preset's HF avatar onto the panel header for the LLM root node.
 *
 * The library doesn't expose a header-icon slot, so we portal a
 * `<ModelAvatar>` into its `[class*="detailIconWrap"]` element and hide
 * the pre-existing <svg> via the sibling CSS module.
 */
export function KMapDetailPanel({
  nodeData,
  onClose,
  onRefresh,
}: {
  nodeData: KMapNodeData;
  onClose: () => void;
  onRefresh?: () => void;
}) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const [iconHost, setIconHost] = useState<HTMLElement | null>(null);

  const avatarAuthor =
    typeof nodeData.avatarAuthor === "string" && nodeData.avatarAuthor
      ? nodeData.avatarAuthor
      : null;

  useLayoutEffect(() => {
    if (!avatarAuthor) {
      setIconHost(null);
      return;
    }
    const w = wrapperRef.current;
    if (!w) return;
    const el = w.querySelector<HTMLElement>('[class*="detailIconWrap"]');
    setIconHost(el ?? null);
  }, [avatarAuthor, nodeData.label, nodeData.icon]);

  return (
    <div
      ref={wrapperRef}
      className={classes.wrapper}
      data-has-avatar={avatarAuthor && iconHost ? "true" : "false"}
    >
      <LibKMapDetailPanel
        nodeData={nodeData}
        onClose={onClose}
        onRefresh={onRefresh}
      />
      {avatarAuthor && iconHost
        ? createPortal(
            <ModelAvatar
              avatarAuthor={avatarAuthor}
              presetLabel={nodeData.label}
              size={36}
            />,
            iconHost,
          )
        : null}
    </div>
  );
}
