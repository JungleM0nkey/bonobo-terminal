import { useEffect, useState } from "react";
import { Alert, Button, Group, TextInput } from "@bonobo/ui";
import { useSettingsStore } from "../../../stores/settingsStore.js";
import { onAuthRequired } from "../../../utils/events.js";
import classes from "./AuthRequiredBanner.module.css";

export function AuthRequiredBanner() {
  const authToken = useSettingsStore((s) => s.authToken);
  const setAuthToken = useSettingsStore((s) => s.setAuthToken);
  const [rejected, setRejected] = useState(false);
  const [draft, setDraft] = useState("");

  useEffect(() => onAuthRequired(() => setRejected(true)), []);

  const visible = !authToken || rejected;
  if (!visible) return null;

  const title = !authToken
    ? "Auth token required"
    : "Auth token rejected (server returned 401)";
  const description = !authToken
    ? "Paste your bearer token below, or check server/.auth-token on the host."
    : "The stored token was rejected. Replace it below, or regenerate it on the host.";

  const submit = () => {
    const next = draft.trim();
    if (!next) return;
    setAuthToken(next);
    setRejected(false);
    setDraft("");
  };

  return (
    <>
      {/* Full-viewport scrim so the rest of the app is visibly disabled while
          the prompt is up. Pointer-events on the scrim swallow clicks so
          accidental input can't reach the dimmed surface. */}
      <div className={classes.scrim} aria-hidden="true" />
      <Alert
        color="yellow"
        variant="filled"
        title={title}
        className={classes.banner}
      >
        <div className={classes.body}>
        <span className={classes.description}>{description}</span>
        <Group gap="xs" wrap="nowrap" className={classes.row}>
          <TextInput
            variant="terminal"
            placeholder="paste token"
            value={draft}
            onChange={(e) => setDraft(e.currentTarget.value)}
            onKeyDown={(e) => { if (e.key === "Enter") submit(); }}
            className={classes.input}
          />
          <Button color="default" variant="outline" onClick={submit} disabled={!draft.trim()}>
            Save
          </Button>
        </Group>
      </div>
      </Alert>
    </>
  );
}
