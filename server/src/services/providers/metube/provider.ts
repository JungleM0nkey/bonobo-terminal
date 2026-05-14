import { probeMeTube } from "./probe.js";
import { metubeMediaDownloadClient } from "./clients/mediaDownload.js";
import type { CapabilityProvider, CapabilityClient } from "../types.js";
import type { CapabilityId } from "../../capabilities/types.js";

export const metubeProvider: CapabilityProvider = {
  id: "metube",
  label: "MeTube",
  defaultPort: 8081,
  offers: ["media-download"],
  meta: { docsUrl: "https://github.com/alexta69/metube" },
  probe: probeMeTube,
  async listResources() {
    return [];
  },
  client<C extends CapabilityId>(handle, capability: C, _binding): CapabilityClient<C> {
    if (capability !== "media-download") {
      throw new Error(`MeTube provider does not implement capability "${capability}"`);
    }
    return metubeMediaDownloadClient(handle) as CapabilityClient<C>;
  },
};
