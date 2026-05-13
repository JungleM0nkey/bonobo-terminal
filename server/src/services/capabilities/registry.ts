import type { CapabilityDef, CapabilityId } from "./types.js";

export const CAPABILITIES: CapabilityDef[] = [
  {
    id: "vision",
    label: "Image analysis",
    requires: ["chat", "vision-input"],
    slo: { probeMs: 3000, requestMs: 60_000, freshnessMs: 60_000 },
  },
  {
    id: "summarize",
    label: "Conversation summary",
    requires: ["chat"],
    slo: { probeMs: 3000, requestMs: 30_000, freshnessMs: 60_000 },
  },
  {
    id: "summarize.fast",
    label: "Fast summary (tool-result aging)",
    requires: ["chat"],
    optional: true,
    slo: { probeMs: 2000, requestMs: 5000, freshnessMs: 60_000 },
  },
  {
    id: "embed",
    label: "Embeddings",
    requires: ["embeddings"],
    slo: { probeMs: 3000, requestMs: 10_000, freshnessMs: 60_000 },
  },
  {
    id: "research",
    label: "Research agent",
    requires: ["chat", "tool-loop"],
    slo: { probeMs: 3000, requestMs: 90_000, freshnessMs: 60_000 },
  },
  {
    id: "vector-store",
    label: "Vector database",
    requires: ["vector-search"],
    slo: { probeMs: 3000, requestMs: 5000, freshnessMs: 60_000 },
  },
  {
    id: "search-index",
    label: "Full-text search",
    requires: ["text-search"],
    slo: { probeMs: 3000, requestMs: 5000, freshnessMs: 60_000 },
  },
  {
    id: "web-fetch",
    label: "Web scraping",
    requires: ["url-fetch"],
    slo: { probeMs: 3000, requestMs: 30_000, freshnessMs: 60_000 },
  },
  {
    id: "video-gen",
    label: "Video generation",
    requires: ["video-gen"],
    slo: { probeMs: 5000, requestMs: 600_000, freshnessMs: 120_000 },
  },
  {
    id: "media-download",
    label: "Media download",
    requires: ["media-download"],
    slo: { probeMs: 3000, requestMs: 30_000, freshnessMs: 60_000 },
  },
];

const BY_ID = new Map(CAPABILITIES.map((c) => [c.id, c]));

export function getCapability(id: CapabilityId): CapabilityDef | undefined {
  return BY_ID.get(id);
}
