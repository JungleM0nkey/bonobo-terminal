import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import classes from "./ModalPortal.module.css";

export interface ModalPortalProps {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
}

export function ModalPortal({ open, onClose, children }: ModalPortalProps) {
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div
      className={classes.overlay}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {children}
    </div>,
    document.body,
  );
}
