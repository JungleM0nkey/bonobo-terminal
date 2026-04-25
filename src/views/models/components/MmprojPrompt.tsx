import { Alert, Button, Modal, Stack, Text, formatBytes } from "@bonobo/ui";
import type { ModelsStore } from "../../../stores/modelsStore.js";
import classes from "./MmprojPrompt.module.css";

type PromptShape = NonNullable<ModelsStore["pendingMmprojPrompt"]>;

interface Props {
  prompt: PromptShape;
  onResolve: (include: boolean) => void;
  onDismiss: () => void;
}

/**
 * Confirms with the user whether to also download the vision companion
 * (`mmproj-*.gguf`) alongside a vision model's primary file. The modal is
 * purely presentational — it delegates the store calls to the parent via
 * callback props so it can be unit-tested without any store plumbing.
 *
 * The X close button fires the "skip companion" path (via `onResolve(false)`)
 * rather than `onDismiss`, because a bare-dismiss leaves no download running
 * at all (the parent cancelled the initial bundle when it detected
 * `mmprojPrompt: true`). Treating dismissal as an explicit skip keeps the
 * user's install intent alive. `onDismiss` is still wired on the store side
 * for edge cases where the modal unmounts without user input.
 */
export function MmprojPrompt({ prompt, onResolve }: Props) {
  const handleSkip = () => onResolve(false);
  const handleBoth = () => onResolve(true);

  return (
    <Modal
      opened={true}
      onClose={handleSkip}
      title="Download vision companion?"
      size="md"
    >
      <Stack gap="sm">
        <Text size="sm">
          This is a vision model. To use it for image input, you also need the
          mmproj companion file.
        </Text>
        <Stack gap="xs">
          <div className={classes.card}>
            <div className={classes.cardHeader}>
              <span className={classes.roleLabel}>Primary</span>
              <span className={`${classes.size} ${classes.sizeDimmed}`}>—</span>
            </div>
            <div className={classes.filename}>{prompt.filename}</div>
          </div>
          <div className={classes.card}>
            <div className={classes.cardHeader}>
              <span className={classes.roleLabel}>Companion</span>
              <span className={classes.size}>
                {formatBytes(prompt.mmprojSize)}
              </span>
            </div>
            <div className={classes.filename}>{prompt.mmprojFilename}</div>
          </div>
        </Stack>
        <Alert color="blue" variant="light">
          Skipping the companion will install the model as text-only.
        </Alert>
      </Stack>
      <Modal.Footer>
        <Button variant="default" onClick={handleSkip}>
          Skip
        </Button>
        <Button variant="filled" onClick={handleBoth}>
          Download both
        </Button>
      </Modal.Footer>
    </Modal>
  );
}
