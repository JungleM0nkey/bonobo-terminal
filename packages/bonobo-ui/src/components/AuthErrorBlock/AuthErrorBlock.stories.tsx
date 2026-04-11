import { AuthErrorBlock } from "./AuthErrorBlock";

export const Default = () => (
  <AuthErrorBlock message="Invalid API key" />
);

export const WithActions = () => (
  <AuthErrorBlock
    message="401 Unauthorized — your API key has expired"
    onUpdateKey={() => console.log("Open settings to update key")}
    onSwitchModel={() => console.log("Switch to local model")}
  />
);
