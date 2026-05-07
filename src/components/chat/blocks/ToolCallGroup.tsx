import { ToolCallGroup as BaseToolCallGroup, type ToolCallGroupProps } from "@bonobo/ui";
import { useSettingsStore } from "../../../stores/settingsStore.js";

type AppToolCallGroupProps = Omit<ToolCallGroupProps, "authToken">;

export function ToolCallGroup(props: AppToolCallGroupProps) {
  const authToken = useSettingsStore((s) => s.authToken);
  return <BaseToolCallGroup {...props} authToken={authToken} />;
}
