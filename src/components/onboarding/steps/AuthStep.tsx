import { useState } from "react";
import { Button, TextInput, Alert } from "@bonobo/ui";
import { useSettingsStore } from "../../../stores/settingsStore.js";
import { useAuthBootstrapStatus } from "../../../hooks/onboarding/useAuthBootstrapStatus.js";
import { apiFetch } from "../../../services/api.js";
import type { StepProps } from "../types.js";
import type { Step } from "../machine.js";
import classes from "./AuthStep.module.css";

export function AuthStep({
  dispatch,
}: StepProps<Extract<Step, { kind: "auth" }>>) {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const setAuthToken = useSettingsStore((s) => s.setAuthToken);
  const { tokenFileExists } = useAuthBootstrapStatus();

  async function submit() {
    setError(null);
    setSubmitting(true);
    try {
      // setAuthToken writes to both Zustand state and localStorage;
      // apiFetch reads from localStorage so this is all that's needed.
      setAuthToken(value);
      const res = await apiFetch("/api/system/whoami");
      if (!res.ok) {
        // Revert the token — it was rejected
        setAuthToken("");
        setError(
          res.status === 401
            ? "That token was rejected. Check server/.auth-token and try again."
            : `Validation failed: HTTP ${res.status}`,
        );
        return;
      }
      dispatch({ type: "ENTER_STEP", step: { kind: "welcome" } });
    } catch (e) {
      setAuthToken("");
      setError(`Could not reach the backend: ${(e as Error).message}`);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className={classes.body}>
      <h2>Enter your auth token</h2>
      <p>
        Bonobo's API is protected by a bearer token. Paste the value from
        <code> server/.auth-token</code> to continue.
      </p>
      {tokenFileExists === false && (
        <Alert color="yellow">
          Token file not found at <code>server/.auth-token</code> — start the
          backend at least once to generate it.
        </Alert>
      )}
      <TextInput
        type="password"
        variant="terminal"
        value={value}
        onChange={(e) => setValue(e.currentTarget.value)}
        placeholder="Paste token"
      />
      {error && <Alert color="red">{error}</Alert>}
      <Button onClick={submit} disabled={!value.trim() || submitting}>
        {submitting ? "Validating..." : "Continue ->"}
      </Button>
    </div>
  );
}
