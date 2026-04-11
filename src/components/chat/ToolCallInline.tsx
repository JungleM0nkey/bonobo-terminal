import { ToolCallInline as BaseToolCallInline, type ToolCallInlineProps } from "@bonobo/ui";
import { useSettingsStore } from "../../stores/settingsStore.js";

type AppToolCallInlineProps = Omit<ToolCallInlineProps, "authToken">;

export function ToolCallInline(props: AppToolCallInlineProps) {
  const authToken = useSettingsStore((s) => s.authToken);
  return <BaseToolCallInline {...props} authToken={authToken} />;
}
