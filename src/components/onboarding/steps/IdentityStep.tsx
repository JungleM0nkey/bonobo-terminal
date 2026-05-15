import { useState } from "react";
import { Button, TextInput } from "@bonobo/ui";
import type { StepProps } from "../types.js";
import type { Step } from "../machine.js";
import classes from "./IdentityStep.module.css";

export function IdentityStep({
  state,
  dispatch,
}: StepProps<Extract<Step, { kind: "identity" }>>) {
  const [label, setLabel] = useState(state.draft.label);
  const [hostname, setHostname] = useState(state.draft.hostname);

  function onNext() {
    if (!hostname.trim()) return;
    dispatch({
      type: "ENTER_STEP",
      step: {
        kind: "discover",
        hostname: hostname.trim(),
        probing: true,
        requestId: `discover-${Date.now()}`,
        results: [],
        enabledKeys: new Set(),
      },
    });
  }

  return (
    <div className={classes.body}>
      <h2>Host details</h2>
      <TextInput
        label="Label"
        value={label}
        onChange={(e) => setLabel(e.currentTarget.value)}
        placeholder="NAS, Inference Server"
      />
      <TextInput
        label="Hostname"
        value={hostname}
        onChange={(e) => setHostname(e.currentTarget.value)}
        placeholder="192.168.1.50 or nas.local"
      />
      <div className={classes.actions}>
        <Button variant="subtle" onClick={() => dispatch({ type: "BACK" })}>
          Back
        </Button>
        <Button onClick={onNext} disabled={!hostname.trim()}>
          Next
        </Button>
      </div>
    </div>
  );
}
