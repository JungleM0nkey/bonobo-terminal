import { probeMeTube } from "./probe.js";
import { metubeMediaDownloadClient } from "./clients/mediaDownload.js";
import type { CapabilityProvider, CapabilityClient, ServiceHandle } from "../types.js";
import type { CapabilityId, BindingRecord } from "../../capabilities/types.js";

export const metubeProvider: CapabilityProvider = {
  id: "metube",
  label: "MeTube",
  defaultPort: 8081,
  offers: ["media-download"],
  meta: {
    docsUrl: "https://github.com/alexta69/metube",
    iconKey: "download",
    description: "yt-dlp web UI for downloading videos and audio.",
  },
  probe: probeMeTube,
  async listResources() {
    return [];
  },
  client<C extends CapabilityId>(handle: ServiceHandle, capability: C, _binding: BindingRecord): CapabilityClient<C> {
    if (capability !== "media-download") {
      throw new Error(`MeTube provider does not implement capability "${capability}"`);
    }
    return metubeMediaDownloadClient(handle) as CapabilityClient<C>;
  },
};
