import { useState, useEffect } from "react";
import { Modal, Button, TextInput } from "@bonobo/ui";
import { useSettingsStore } from "../../../stores/settingsStore.js";
import { USER_AVATARS, UserAvatar } from "./userAvatars.js";
import classes from "./UserAvatarPicker.module.css";

interface UserAvatarPickerProps {
  opened: boolean;
  onClose: () => void;
}

/**
 * Modal that lets the user pick an avatar and edit their displayed username.
 * Selections commit immediately to settingsStore (no Save button needed for
 * avatar — the click IS the commit), so closing the modal preserves the
 * choice. The username field debounces commit to avoid spamming the store on
 * every keystroke.
 */
export function UserAvatarPicker({ opened, onClose }: UserAvatarPickerProps) {
  const userAvatarId = useSettingsStore((s) => s.userAvatarId);
  const setUserAvatarId = useSettingsStore((s) => s.setUserAvatarId);
  const username = useSettingsStore((s) => s.username);
  const setUsername = useSettingsStore((s) => s.setUsername);

  const [draftName, setDraftName] = useState(username);

  // Re-seed the local draft whenever the modal opens so the input reflects the
  // latest persisted value even if it was edited elsewhere.
  useEffect(() => {
    if (opened) setDraftName(username);
  }, [opened, username]);

  // Debounce username commits — typing should feel snappy but we don't want
  // each keystroke to fan out to every <ChatMessage> subscriber.
  useEffect(() => {
    if (draftName === username) return;
    const id = setTimeout(() => setUsername(draftName), 250);
    return () => clearTimeout(id);
  }, [draftName, username, setUsername]);

  return (
    <Modal opened={opened} onClose={onClose} title="Identity" size="md">
      <div className={classes.body}>
        <div className={classes.section}>
          <span className={classes.sectionLabel}>Display name</span>
          <TextInput
            value={draftName}
            onChange={(e) => setDraftName(e.currentTarget.value)}
            placeholder="You"
            maxLength={48}
            variant="terminal"
            aria-label="Display name"
          />
        </div>

        <div className={classes.section}>
          <span className={classes.sectionLabel}>Avatar</span>
          <div className={classes.grid} role="radiogroup" aria-label="Choose avatar">
            {USER_AVATARS.map((a) => {
              const selected = a.id === userAvatarId;
              return (
                <button
                  key={a.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  data-selected={selected || undefined}
                  className={classes.tile}
                  onClick={() => setUserAvatarId(a.id)}
                  title={a.label}
                >
                  <UserAvatar avatarId={a.id} size={36} />
                  <span className={classes.tileLabel}>{a.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <Modal.Footer>
        <Button onClick={onClose}>Done</Button>
      </Modal.Footer>
    </Modal>
  );
}
