import { probeCrawl4ai } from "./probe.js";
import { crawl4aiWebFetchClient } from "./clients/webFetch.js";
import type { CapabilityProvider, CapabilityClient, ServiceHandle } from "../types.js";
import type { CapabilityId, BindingRecord } from "../../capabilities/types.js";

export const crawl4aiProvider: CapabilityProvider = {
  id: "crawl4ai",
  label: "Crawl4AI",
  defaultPort: 11235,
  offers: ["url-fetch"],
  meta: {
    docsUrl: "https://github.com/unclecode/crawl4ai",
    iconKey: "web",
    description: "Headless browser scraper that renders JS pages.",
  },
  probe: probeCrawl4ai,
  async listResources() {
    return [];
  },
  client<C extends CapabilityId>(handle: ServiceHandle, capability: C, _binding: BindingRecord): CapabilityClient<C> {
    if (capability !== "web-fetch") {
      throw new Error(`Crawl4AI provider does not implement capability "${capability}"`);
    }
    return crawl4aiWebFetchClient(handle) as CapabilityClient<C>;
  },
};
