/**
 * Frontend resolution of the stable `iconKey` strings emitted by the backend
 * capability + provider registry. Mirrors the `categoryIcons.ts` pattern:
 * a single static map consumed by BindStep, the settings CapabilityRow,
 * DiscoverStep, and HostCard.
 *
 * Backend stays UI-dep free — it ships strings like "photo" / "ollama";
 * this file is the only place that imports Tabler icons for capability/provider
 * decoration. Capability and provider iconKeys share a single map so the
 * overlapping keys (e.g. "vector-store", "web", "video") can never drift.
 */

import {
  IconBolt,
  IconCloudComputing,
  IconCloudDownload,
  IconCpu,
  IconDatabase,
  IconListSearch,
  IconNotes,
  IconPhoto,
  IconSearch,
  IconServer2,
  IconVector,
  IconVideo,
  IconWorld,
} from "@tabler/icons-react";

type IconComponent = typeof IconBolt;

/** Single source of truth for iconKey → Tabler icon. Capability iconKeys
 *  (from `CapabilityDef.iconKey`) and provider iconKeys (from
 *  `provider.meta.iconKey`) intentionally share the namespace where the
 *  visual is the same (e.g. "vector-store" → IconDatabase). */
const ICON_BY_KEY: Record<string, IconComponent> = {
  // capability keys
  photo: IconPhoto,
  summarize: IconNotes,
  bolt: IconBolt,
  embed: IconVector,
  research: IconSearch,
  "vector-store": IconDatabase,
  "search-index": IconListSearch,
  web: IconWorld,
  video: IconVideo,
  download: IconCloudDownload,
  // provider-only keys
  ollama: IconCpu,
  "cloud-ai": IconCloudComputing,
};

export const DefaultCapabilityIcon = IconBolt;
export const DefaultProviderIcon = IconServer2;

export function capabilityIcon(key: string | undefined): IconComponent {
  return (key && ICON_BY_KEY[key]) || DefaultCapabilityIcon;
}

export function providerIcon(key: string | undefined): IconComponent {
  return (key && ICON_BY_KEY[key]) || DefaultProviderIcon;
}

export type { IconComponent };
