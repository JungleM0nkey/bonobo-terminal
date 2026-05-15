import { Modal } from "@bonobo/ui";
import { useOnboardingMachine } from "./useOnboardingMachine.js";
import { useSettingsStore } from "../../stores/settingsStore.js";
import { OnboardingFlow } from "./OnboardingFlow.js";

interface AddHostModalProps {
  opened: boolean;
  onClose: () => void;
  onHostAdded?: () => void;
}

export function AddHostModal({ opened, onClose, onHostAdded }: AddHostModalProps) {
  const authToken = useSettingsStore((s) => s.authToken);
  const machine = useOnboardingMachine({
    mode: "add-host",
    hasAuthToken: !!authToken,
  });

  // Trigger onHostAdded once the flow reaches `done`
  if (machine.state.step.kind === "done" && onHostAdded) {
    queueMicrotask(onHostAdded);
  }

  return (
    <Modal opened={opened} onClose={onClose} title="Add host" size="lg">
      <OnboardingFlow
        state={machine.state}
        dispatch={machine.dispatch}
        onClose={onClose}
      />
    </Modal>
  );
}
