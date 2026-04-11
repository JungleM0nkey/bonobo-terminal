import { ModelStatusBanner } from "./ModelStatusBanner";

const noop = () => {};

export const Running = () => (
  <ModelStatusBanner
    llamaStatus="running"
    llamaError={null}
    presetIsRemote={false}
    presetLabel="Qwen3.5 Q4_K_M"
    bannerFlash={false}
    pickerOpen={false}
    actionLoading={null}
    onTogglePicker={() => console.log("toggle picker")}
    onToggleSettings={() => console.log("toggle settings")}
    onAction={(a) => console.log("action:", a)}
  />
);

export const Stopped = () => (
  <ModelStatusBanner
    llamaStatus="stopped"
    llamaError={null}
    presetIsRemote={false}
    presetLabel="Qwen3.5 Q4_K_M"
    bannerFlash={false}
    pickerOpen={false}
    actionLoading={null}
    onTogglePicker={noop}
    onToggleSettings={noop}
    onAction={(a) => console.log("action:", a)}
  />
);

export const Remote = () => (
  <ModelStatusBanner
    llamaStatus="stopped"
    llamaError={null}
    presetIsRemote={true}
    presetLabel="GPT-4o"
    bannerFlash={false}
    pickerOpen={false}
    actionLoading={null}
    onTogglePicker={noop}
    onToggleSettings={noop}
    onAction={noop}
  />
);

export const Starting = () => (
  <ModelStatusBanner
    llamaStatus="starting"
    llamaError={null}
    presetIsRemote={false}
    presetLabel="Loading..."
    bannerFlash={false}
    pickerOpen={false}
    actionLoading={null}
    onTogglePicker={noop}
    onToggleSettings={noop}
    onAction={noop}
  />
);
