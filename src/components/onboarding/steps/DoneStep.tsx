import { Button } from "@bonobo/ui";
import { apiFetch } from "../../../services/api.js";
import type { StepProps } from "../types.js";
import type { Step } from "../machine.js";
import classes from "./DoneStep.module.css";

export function DoneStep({
  mode,
  dispatch,
  onClose,
}: StepProps<Extract<Step, { kind: "done" }>>) {
  function finish() {
    if (mode === "first-run") {
      // Persist dismissal so the overlay doesn't reappear
      dispatch({ type: "DISMISS" });
      void apiFetch("/api/onboarding/dismiss", {
        method: "POST",
        body: JSON.stringify({ dismissed: true }),
      }).catch(() => {});
    }
    onClose();
  }

  return (
    <div className={classes.body}>
      <h2>{mode === "first-run" ? "You're set up." : "Host added."}</h2>
      <p>
        {mode === "first-run"
          ? "Capabilities you bound are active. Models you installed will continue downloading in the background."
          : "You can manage this host and its capabilities from Settings → Hosts and → Capabilities."}
      </p>
      <div className={classes.actions}>
        {mode === "add-host" && (
          <Button
            variant="subtle"
            onClick={() =>
              dispatch({
                type: "ENTER_STEP",
                step: { kind: "identity", draft: { label: "", hostname: "" } },
              })
            }
          >
            + Add another
          </Button>
        )}
        <Button onClick={finish}>
          {mode === "first-run" ? "Start chatting" : "Close"}
        </Button>
      </div>
    </div>
  );
}
