/**
 * Confirmation modal shown when the live-write trigger wants to discard
 * unsaved edits on the same script the model is about to write to. State is
 * stashed in `uiStore.liveWritePreemptRequest` by `streamCallbacks`; this
 * component decides what to do with the request.
 */

import { useState } from "react";
import { Modal } from "@bonobo/ui";
import { useUIStore } from "../../stores/uiStore";
import { useSettingsStore } from "../../stores/settingsStore";

export function LiveWritePreemptModal() {
  const request = useUIStore((s) => s.liveWritePreemptRequest);
  const setRequest = useUIStore((s) => s.setLiveWritePreemptRequest);
  const openProjectEditor = useUIStore((s) => s.openProjectEditor);
  const setDismiss = useSettingsStore((s) => s.setDismissLiveWritePreemptWarning);

  const [dismissChecked, setDismissChecked] = useState(false);

  if (!request) return null;

  const handleCancel = () => {
    setRequest(null);
  };

  const handleContinue = () => {
    if (dismissChecked) setDismiss(true);
    const { projectId, scriptId, toolCallId } = request;
    setRequest(null);
    openProjectEditor(projectId, scriptId, { mode: "live-write", toolCallId });
  };

  return (
    <Modal opened onClose={handleCancel} title="Model is writing to this file" size="sm">
      <div style={{ fontSize: 12, color: "var(--bonobo-color-text)", lineHeight: 1.5 }}>
        Your unsaved changes to this script will be discarded if you watch the
        model write. Continue?
      </div>
      <label style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 12, fontSize: 11, color: "var(--bonobo-color-dimmed)" }}>
        <input
          type="checkbox"
          checked={dismissChecked}
          onChange={(e) => setDismissChecked(e.currentTarget.checked)}
        />
        Don't ask again
      </label>
      <Modal.Footer>
        <button
          type="button"
          onClick={handleCancel}
          style={{
            fontFamily: "var(--font-mono)",
            fontSize: 11,
            padding: "6px 14px",
            border: "var(--border-default)",
            background: "none",
            color: "var(--bonobo-color-dimmed)",
            cursor: "pointer",
          }}
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={handleContinue}
          style={{
            fontFamily: "var(--font-mono)",
            fontSize: 11,
            padding: "6px 14px",
            border: "var(--border-default)",
            background: "var(--bonobo-color-blue-9)",
            borderColor: "var(--bonobo-color-blue-9)",
            color: "white",
            cursor: "pointer",
          }}
        >
          Watch live
        </button>
      </Modal.Footer>
    </Modal>
  );
}
