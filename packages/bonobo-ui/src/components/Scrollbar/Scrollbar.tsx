import type { ReactNode, Ref, UIEventHandler } from "react";
import { ScrollArea } from "@mantine/core";

export interface ScrollbarProps {
  children: ReactNode;
  viewportRef?: Ref<HTMLDivElement>;
  onScroll?: UIEventHandler<HTMLDivElement>;
  className?: string;
}

/** Thin wrapper around Mantine's ScrollArea that forwards the viewport ref and scroll handler. */
export function Scrollbar({ children, viewportRef, onScroll, className }: ScrollbarProps) {
  return (
    <ScrollArea
      h="100%"
      type="hover"
      scrollbarSize={10}
      viewportRef={viewportRef}
      onScrollPositionChange={onScroll as never}
      className={className}
    >
      {children}
    </ScrollArea>
  );
}
