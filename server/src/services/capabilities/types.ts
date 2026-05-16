// Capability-layer type system. These types are stable across providers.

export type CapabilityId =
  | "vision"
  | "summarize"
  | "summarize.fast"
  | "embed"
  | "research"
  | "vector-store"
  | "search-index"
  | "web-fetch"
  | "video-gen"
  | "media-download";

/** Abstract capabilities a provider claims to offer. A provider matches
 *  a CapabilityDef if its `offers` is a superset of the def's `requires`. */
export type ProviderOffer =
  | "chat"
  | "vision-input"
  | "embeddings"
  | "tool-loop"
  | "vector-search"
  | "text-search"
  | "url-fetch"
  | "video-gen"
  | "media-download";

export interface CapabilitySlo {
  /** Maximum wall-clock for a single probe in ms. */
  probeMs: number;
  /** Default request deadline in ms. Provider clients may shorten but not extend. */
  requestMs: number;
  /** Window after which the UI status pulse renders "stale". */
  freshnessMs: number;
}

export interface CapabilityDef {
  id: CapabilityId;
  label: string;
  /** One short sentence (~10 words) shown in onboarding + settings rows. */
  description: string;
  /** Stable string token resolved to a Tabler icon by the frontend
   *  `CAP_ICON_BY_KEY` map. Backend stays UI-dep free. */
  iconKey: string;
  requires: ProviderOffer[];
  slo: CapabilitySlo;
  /** When true, callers MUST tolerate `tryGetClient` returning null
   *  by falling back to a degraded mode instead of surfacing an error. */
  optional?: boolean;
}

export interface BindingRecord {
  hostId: string;
  providerId: string;
  /** Optional model/resource id within the provider (e.g. "qwen3:8b"). */
  model?: string;
}

export interface BindingDescription {
  capability: CapabilityId;
  bound: boolean;
  hostId?: string;
  hostLabel?: string;
  providerId?: string;
  model?: string;
  /** Most recent probe state for the bound service, if any. */
  // "stale" is emitted by the Phase D UI layer when lastProbeAt + freshnessMs < now,
  // not by the resolver (the resolver only knows current breaker / probe state).
  // TODO(phase-d): wire the staleness check into describeBinding once the health
  // monitor lands.
  status: "online" | "stale" | "offline" | "circuit-open" | "unbound";
  lastProbeAt?: string;
}
