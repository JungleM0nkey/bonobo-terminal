import { probeComfyUI } from "./probe.js";
import { comfyuiVideoGenClient } from "./clients/videoGen.js";
import type { CapabilityProvider, CapabilityClient } from "../types.js";
import type { CapabilityId } from "../../capabilities/types.js";

export const comfyuiProvider: CapabilityProvider = {
  id: "comfyui",
  label: "ComfyUI",
  defaultPort: 8188,
  offers: ["video-gen"],
  meta: { docsUrl: "https://github.com/comfyanonymous/ComfyUI" },
  probe: probeComfyUI,
  async listResources() {
    return [];
  },
  client<C extends CapabilityId>(handle, capability: C, _binding): CapabilityClient<C> {
    if (capability !== "video-gen") {
      throw new Error(`ComfyUI provider does not implement capability "${capability}"`);
    }
    return comfyuiVideoGenClient(handle) as CapabilityClient<C>;
  },
};
