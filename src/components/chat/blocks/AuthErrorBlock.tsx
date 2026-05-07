import { useCallback } from "react";
import { AuthErrorBlock as BaseAuthErrorBlock } from "@bonobo/ui";
import { useUIStore } from "../../../stores/uiStore.js";

interface AuthErrorBlockProps {
  message: string;
}

export function AuthErrorBlock({ message }: AuthErrorBlockProps) {
  const handleUpdateKey = useCallback(() => {
    useUIStore.getState().openSettingsTab("remote");
  }, []);

  const handleSwitchModel = useCallback(() => {
    useUIStore.getState().openSettingsTab("local");
  }, []);

  return (
    <BaseAuthErrorBlock
      message={message}
      onUpdateKey={handleUpdateKey}
      onSwitchModel={handleSwitchModel}
    />
  );
}
