import { useEffect, useRef } from "react";
import { ActionIcon, Tooltip } from "@bonobo/ui";
import { IconPlayerPlayFilled, IconX } from "@tabler/icons-react";
import classes from "./ActivationConfirm.module.css";

interface ActivationConfirmProps {
  /** Model label shown inside the prompt. */
  modelLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}

const stop = (e: React.SyntheticEvent): void => {
  e.stopPropagation();
  e.preventDefault();
};

/**
 * Confirmation overlay that paints over a model card's body. Used by
 * `LocalModelCard` and `RemoteCatalogRow` to gate a click-to-activate
 * action behind an explicit Start/Cancel choice instead of swapping
 * llama-server (or selecting a remote preset) on a single misfired click.
 *
 * The overlay anchors absolutely to the card's `.wrapper` (which already
 * carries `position: relative`), blurs the card body behind it, and
 * exposes two colored icons — teal play (Start) and red X (Cancel). Esc
 * or backdrop click cancels; Start is autofocused so Enter confirms
 * without an extra tab. The model label survives as the Start tooltip /
 * `aria-label` so screen readers still announce which model is staged.
 */
export function ActivationConfirm({
  modelLabel,
  onConfirm,
  onCancel,
}: ActivationConfirmProps) {
  const startButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    startButtonRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") {
        e.preventDefault();
        onCancel();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onCancel]);

  return (
    <div
      className={classes.overlay}
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        stop(e);
        onCancel();
      }}
    >
      <div
        className={classes.row}
        onClick={stop}
        onPointerDown={stop}
      >
        <Tooltip label={`Start ${modelLabel}`}>
          <ActionIcon
            ref={startButtonRef}
            variant="subtle"
            color="teal"
            size="sm"
            className={`${classes.iconBtn} ${classes.startBtn}`}
            aria-label={`Start ${modelLabel}`}
            onClick={(e) => {
              stop(e);
              onConfirm();
            }}
          >
            <IconPlayerPlayFilled size={12} />
          </ActionIcon>
        </Tooltip>
        <Tooltip label="Cancel">
          <ActionIcon
            variant="subtle"
            color="red"
            size="sm"
            className={`${classes.iconBtn} ${classes.cancelBtn}`}
            aria-label="Cancel"
            onClick={(e) => {
              stop(e);
              onCancel();
            }}
          >
            <IconX size={12} />
          </ActionIcon>
        </Tooltip>
      </div>
    </div>
  );
}
