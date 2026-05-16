import { listProviders } from "../providers/registry.js";
import type { CapabilityDef, CapabilityId } from "./types.js";

export const CAPABILITIES: CapabilityDef[] = [
  {
    id: "vision",
    label: "Image analysis",
    description: "Lets the model see images you attach in chat.",
    iconKey: "photo",
    requires: ["chat", "vision-input"],
    slo: { probeMs: 3000, requestMs: 60_000, freshnessMs: 60_000 },
  },
  {
    id: "summarize",
    label: "Conversation summary",
    description: "Compacts long chat history to stay within context.",
    iconKey: "summarize",
    requires: ["chat"],
    slo: { probeMs: 3000, requestMs: 30_000, freshnessMs: 60_000 },
  },
  {
    id: "summarize.fast",
    label: "Fast summary",
    description: "Quick local model that trims long tool results.",
    iconKey: "bolt",
    requires: ["chat"],
    optional: true,
    slo: { probeMs: 2000, requestMs: 5000, freshnessMs: 60_000 },
  },
  {
    id: "embed",
    label: "Embeddings",
    description: "Turns text into vectors for semantic memory search.",
    iconKey: "embed",
    requires: ["embeddings"],
    slo: { probeMs: 3000, requestMs: 10_000, freshnessMs: 60_000 },
  },
  {
    id: "research",
    label: "Research agent",
    description: "Background agent that searches the web and summarises.",
    iconKey: "research",
    requires: ["chat", "tool-loop"],
    slo: { probeMs: 3000, requestMs: 90_000, freshnessMs: 60_000 },
  },
  {
    id: "vector-store",
    label: "Vector database",
    description: "Stores embeddings for long-term semantic memory.",
    iconKey: "vector-store",
    requires: ["vector-search"],
    slo: { probeMs: 3000, requestMs: 5000, freshnessMs: 60_000 },
  },
  {
    id: "search-index",
    label: "Full-text search",
    description: "Indexes scraped pages for fast keyword lookup.",
    iconKey: "search-index",
    requires: ["text-search"],
    slo: { probeMs: 3000, requestMs: 5000, freshnessMs: 60_000 },
  },
  {
    id: "web-fetch",
    label: "Web scraping",
    description: "Fetches and renders pages the model wants to read.",
    iconKey: "web",
    requires: ["url-fetch"],
    slo: { probeMs: 3000, requestMs: 30_000, freshnessMs: 60_000 },
  },
  {
    id: "video-gen",
    label: "Video generation",
    description: "Generates video clips from a prompt or image.",
    iconKey: "video",
    requires: ["video-gen"],
    slo: { probeMs: 5000, requestMs: 600_000, freshnessMs: 120_000 },
  },
  {
    id: "media-download",
    label: "Media download",
    description: "Downloads videos and audio from URLs you paste.",
    iconKey: "download",
    requires: ["media-download"],
    slo: { probeMs: 3000, requestMs: 30_000, freshnessMs: 60_000 },
  },
];

const BY_ID = new Map(CAPABILITIES.map((c) => [c.id, c]));

export function getCapability(id: CapabilityId): CapabilityDef | undefined {
  return BY_ID.get(id);
}

export function assertCapabilityCoverage(): void {
  const offered = new Set<string>();
  for (const p of listProviders()) {
    for (const o of p.offers) offered.add(o);
  }
  const uncovered: string[] = [];
  for (const cap of CAPABILITIES) {
    if (cap.optional) continue;
    const missing = cap.requires.filter((r) => !offered.has(r));
    if (missing.length > 0) {
      uncovered.push(`${cap.id} (missing: ${missing.join(", ")})`);
    }
  }
  if (uncovered.length > 0) {
    throw new Error(
      `Capability coverage drift — no registered provider offers required capabilities for: ${uncovered.join("; ")}`,
    );
  }
}
